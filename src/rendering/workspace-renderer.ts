export type Color = readonly [number, number, number, number];
export interface ScreenPoint {
  x: number;
  y: number;
}
export type DrawCommand =
  | {
      type: "line";
      a: ScreenPoint;
      b: ScreenPoint;
      color: Color;
      width: number;
    }
  | {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      color: Color;
    };
export interface Scene {
  width: number;
  height: number;
  background: Color;
  commands: DrawCommand[];
}

const shader = /* wgsl */ `
struct View { size: vec2f, padding: vec2f }
@group(0) @binding(0) var<uniform> view: View;
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) edge: f32,
  @location(2) radius: f32,
}
@vertex fn vertexMain(@location(0) position: vec2f, @location(1) color: vec4f,
  @location(2) edge: f32, @location(3) radius: f32) -> VertexOutput {
  var output: VertexOutput;
  output.position = vec4f(position.x / view.size.x * 2.0 - 1.0, 1.0 - position.y / view.size.y * 2.0, 0.0, 1.0);
  output.color = color;
  output.edge = edge;
  output.radius = radius;
  return output;
}
@fragment fn fragmentMain(input: VertexOutput) -> @location(0) vec4f {
  let coverage = clamp((1.0 - abs(input.edge)) * input.radius, 0.0, 1.0);
  return vec4f(input.color.rgb, input.color.a * coverage);
}`;

/** A small retained device with one reusable vertex buffer; geometry stays in mm above this layer. */
export class WebGPUWorkspaceRenderer {
  readonly name = "WebGPU";
  private buffer: GPUBuffer | null = null;
  private capacity = 0;
  private disposed = false;
  private constructor(
    private canvas: HTMLCanvasElement,
    private device: GPUDevice,
    private context: GPUCanvasContext,
    private pipeline: GPURenderPipeline,
    private uniform: GPUBuffer,
    private bindGroup: GPUBindGroup,
  ) {}

  static async create(
    canvas: HTMLCanvasElement,
    onLost: () => void,
    isActive: () => boolean = () => true,
  ): Promise<WebGPUWorkspaceRenderer | null> {
    if (!navigator.gpu) return null;
    let device: GPUDevice | undefined;
    try {
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter || !isActive()) return null;
      device = await adapter.requestDevice();
      if (!isActive()) {
        device.destroy();
        return null;
      }
      const format = navigator.gpu.getPreferredCanvasFormat();
      const module = device.createShaderModule({ code: shader });
      const pipeline = await device.createRenderPipelineAsync({
        layout: "auto",
        vertex: {
          module,
          entryPoint: "vertexMain",
          buffers: [
            {
              arrayStride: 32,
              attributes: [
                { shaderLocation: 0, offset: 0, format: "float32x2" },
                { shaderLocation: 1, offset: 8, format: "float32x4" },
                { shaderLocation: 2, offset: 24, format: "float32" },
                { shaderLocation: 3, offset: 28, format: "float32" },
              ],
            },
          ],
        },
        fragment: {
          module,
          entryPoint: "fragmentMain",
          targets: [
            {
              format,
              blend: {
                color: {
                  srcFactor: "src-alpha",
                  dstFactor: "one-minus-src-alpha",
                  operation: "add",
                },
                alpha: {
                  srcFactor: "one",
                  dstFactor: "one-minus-src-alpha",
                  operation: "add",
                },
              },
            },
          ],
        },
        primitive: { topology: "triangle-list" },
      });
      // Initialize the canvas only after async work finishes. This prevents a cancelled
      // React Strict Mode mount from reconfiguring the next mount's live GPU context.
      if (!isActive()) {
        device.destroy();
        return null;
      }
      const context = canvas.getContext("webgpu");
      if (!context) {
        device.destroy();
        return null;
      }
      context.configure({ device, format, alphaMode: "opaque" });
      const uniform = device.createBuffer({
        size: 16,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      const bindGroup = device.createBindGroup({
        layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 0, resource: { buffer: uniform } }],
      });
      const renderer = new WebGPUWorkspaceRenderer(
        canvas,
        device,
        context,
        pipeline,
        uniform,
        bindGroup,
      );
      void device.lost.then(() => {
        if (!renderer.disposed) onLost();
      });
      return renderer;
    } catch {
      device?.destroy();
      return null;
    }
  }

  render(scene: Scene, dpr: number) {
    if (this.disposed || scene.width <= 0 || scene.height <= 0) return;
    const pixelWidth = Math.max(1, Math.round(scene.width * dpr));
    const pixelHeight = Math.max(1, Math.round(scene.height * dpr));
    if (
      this.canvas.width !== pixelWidth ||
      this.canvas.height !== pixelHeight
    ) {
      this.canvas.width = pixelWidth;
      this.canvas.height = pixelHeight;
    }
    const data = new Float32Array(scene.commands.length * 6 * 8);
    let cursor = 0;
    const vertex = (
      x: number,
      y: number,
      color: Color,
      edge: number,
      radius: number,
    ) => {
      data[cursor++] = x;
      data[cursor++] = y;
      data[cursor++] = color[0];
      data[cursor++] = color[1];
      data[cursor++] = color[2];
      data[cursor++] = color[3];
      data[cursor++] = edge;
      data[cursor++] = radius;
    };
    for (const command of scene.commands) {
      if (command.type === "rect") {
        const { x, y, width, height, color } = command;
        vertex(x, y, color, 0, 100);
        vertex(x + width, y, color, 0, 100);
        vertex(x, y + height, color, 0, 100);
        vertex(x, y + height, color, 0, 100);
        vertex(x + width, y, color, 0, 100);
        vertex(x + width, y + height, color, 0, 100);
      } else {
        const { a, b, color, width } = command;
        const length = Math.hypot(b.x - a.x, b.y - a.y);
        if (!length) continue;
        const radius = width / 2 + 0.8;
        const nx = (-(b.y - a.y) / length) * radius;
        const ny = ((b.x - a.x) / length) * radius;
        vertex(a.x + nx, a.y + ny, color, 1, radius);
        vertex(a.x - nx, a.y - ny, color, -1, radius);
        vertex(b.x + nx, b.y + ny, color, 1, radius);
        vertex(b.x + nx, b.y + ny, color, 1, radius);
        vertex(a.x - nx, a.y - ny, color, -1, radius);
        vertex(b.x - nx, b.y - ny, color, -1, radius);
      }
    }
    const byteSize = cursor * 4;
    if (!this.buffer || byteSize > this.capacity) {
      this.buffer?.destroy();
      this.capacity = Math.max(
        4096,
        2 ** Math.ceil(Math.log2(Math.max(1, byteSize))),
      );
      this.buffer = this.device.createBuffer({
        size: this.capacity,
        usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST,
      });
    }
    this.device.queue.writeBuffer(
      this.uniform,
      0,
      new Float32Array([scene.width, scene.height, 0, 0]),
    );
    if (byteSize)
      this.device.queue.writeBuffer(this.buffer, 0, data.buffer, 0, byteSize);
    const encoder = this.device.createCommandEncoder();
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: this.context.getCurrentTexture().createView(),
          clearValue: {
            r: scene.background[0],
            g: scene.background[1],
            b: scene.background[2],
            a: 1,
          },
          loadOp: "clear",
          storeOp: "store",
        },
      ],
    });
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroup);
    pass.setVertexBuffer(0, this.buffer);
    pass.draw(cursor / 8);
    pass.end();
    this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.disposed = true;
    this.buffer?.destroy();
    this.uniform.destroy();
    this.context.unconfigure();
    this.device.destroy();
  }
}

export function renderCanvas2D(
  context: CanvasRenderingContext2D,
  scene: Scene,
) {
  const css = (color: Color) =>
    `rgba(${Math.round(color[0] * 255)},${Math.round(color[1] * 255)},${Math.round(color[2] * 255)},${color[3]})`;
  context.fillStyle = css(scene.background);
  context.fillRect(0, 0, scene.width, scene.height);
  context.lineCap = "round";
  for (const command of scene.commands) {
    if (command.type === "rect") {
      context.fillStyle = css(command.color);
      context.fillRect(command.x, command.y, command.width, command.height);
    } else {
      context.strokeStyle = css(command.color);
      context.lineWidth = command.width;
      context.beginPath();
      context.moveTo(command.a.x, command.a.y);
      context.lineTo(command.b.x, command.b.y);
      context.stroke();
    }
  }
}
