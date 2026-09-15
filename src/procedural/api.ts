import { boundsOfPoints, createPathShape } from "../core/geometry";
import type { Point, Shape, ShapePath } from "../core/types";
import { executeProcedural } from "./runtime";

export const examples = [
  {
    id: "spiral",
    name: "Archimedean spiral",
    code: '// All coordinates are millimeters. Origin: bottom-left.\nspiral({ cx: 150, cy: 100, radius: 55, turns: 6, name: "Six-turn spiral" });',
  },
  {
    id: "gears",
    name: "Gear study",
    code: '// Decorative gear outlines, not an involute tooth design.\ngear({ cx: 110, cy: 100, radius: 38, teeth: 20 });\ncircle(110, 100, 7, { name: "Axle opening" });\ngear({ cx: 174, cy: 100, radius: 29, teeth: 15, phase: Math.PI / 15 });\ncircle(174, 100, 5, { name: "Small axle" });',
  },
  {
    id: "wave",
    name: "Wave field",
    code: "for (let row = 0; row < 12; row++) {\n  const points = [];\n  for (let x = 0; x <= 200; x += 0.5) {\n    const y = 50 + row * 8 + Math.sin(x / 15 + row / 3) * 5;\n    points.push([50 + x, y]);\n  }\n  path(points, { name: `Wave ${row + 1}` });\n}",
  },
  {
    id: "rosette",
    name: "Parametric rosette",
    code: 'const points = [];\nfor (let i = 0; i < 1600; i++) {\n  const t = i / 1600 * Math.PI * 2;\n  const r = 45 + 13 * Math.cos(9 * t);\n  points.push([150 + r * Math.cos(t), 100 + r * Math.sin(t)]);\n}\npath(points, { closed: true, name: "Nine-petal rosette" });',
  },
];

/** Revalidates untrusted worker data before geometry enters the app or job generator. */
export function validateProceduralOutput(value: unknown): Shape[] {
  if (!Array.isArray(value) || !value.length || value.length > 2000)
    throw new Error("Generator must produce between 1 and 2,000 shapes.");
  let count = 0;
  return value.map((entry, index) => {
    if (
      !entry ||
      typeof entry !== "object" ||
      !Array.isArray(entry.paths) ||
      !entry.paths.length ||
      entry.paths.length > 2000
    )
      throw new Error(`Generated shape ${index + 1} has invalid paths.`);
    if (typeof entry.name !== "string" || entry.name.length > 100)
      throw new Error(`Generated shape ${index + 1} has an invalid name.`);
    const paths: ShapePath[] = entry.paths.map((item: unknown) => {
      if (
        !item ||
        typeof item !== "object" ||
        !("points" in item) ||
        !Array.isArray(item.points) ||
        item.points.length < 2 ||
        !("closed" in item) ||
        typeof item.closed !== "boolean"
      )
        throw new Error(
          "Each generated path needs at least two points and a boolean closed flag.",
        );
      if ((count += item.points.length) > 100000)
        throw new Error("Procedural output is limited to 100,000 points.");
      const points: Point[] = item.points.map((p: unknown) => {
        if (
          !p ||
          typeof p !== "object" ||
          !("x" in p) ||
          !("y" in p) ||
          typeof p.x !== "number" ||
          typeof p.y !== "number" ||
          !Number.isFinite(p.x) ||
          !Number.isFinite(p.y) ||
          Math.abs(p.x) > 100000 ||
          Math.abs(p.y) > 100000
        )
          throw new Error(
            "Generated coordinates must be finite numbers between -100,000 and 100,000.",
          );
        return { x: p.x, y: p.y };
      });
      return { points, closed: item.closed };
    });
    const bounds = boundsOfPoints(paths.flatMap((path) => path.points)),
      x = (bounds.minX + bounds.maxX) / 2,
      y = (bounds.minY + bounds.maxY) / 2;
    const shape = createPathShape(
      paths.map((path) => ({
        ...path,
        points: path.points.map((p) => ({ x: p.x - x, y: p.y - y })),
      })),
      entry.name,
      "procedural",
    );
    return { ...shape, x, y };
  });
}

/** Runs pasted code in a disposable worker, inside an opaque-origin sandbox iframe.
 * The iframe CSP is inherited by its worker and blocks network and external imports.
 * Termination bounds execution time; output checks bound accepted geometry.
 */
export function runProcedural(code: string): Promise<Shape[]> {
  if (typeof code !== "string" || !code.trim())
    return Promise.reject(
      new Error(
        "Enter JavaScript that calls path(), rect(), circle(), spiral(), or gear().",
      ),
    );
  if (code.length > 100000)
    return Promise.reject(
      new Error("Procedural scripts are limited to 100 KB."),
    );
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID(),
      frame = document.createElement("iframe");
    frame.hidden = true;
    frame.setAttribute("sandbox", "allow-scripts");
    frame.setAttribute("aria-hidden", "true");
    frame.title = "Isolated geometry generator";
    const workerSource = `const execute = ${executeProcedural.toString()};\nfor (const key of ['fetch','XMLHttpRequest','WebSocket','EventSource','importScripts','Worker','SharedWorker']) { try { Object.defineProperty(self,key,{value:undefined,writable:false,configurable:false}); } catch {} }\nself.onmessage = event => { try { const shapes = execute(event.data); self.postMessage({ shapes }); } catch (error) { self.postMessage({ error: error && error.message ? String(error.message) : String(error) }); } };`;
    const bootstrap = `const id=${JSON.stringify(id)}; let worker; let blobUrl; let workerTimer; const send=data=>parent.postMessage({id,...data},'*'); const stop=()=>{clearTimeout(workerTimer);if(worker)worker.terminate();if(blobUrl)URL.revokeObjectURL(blobUrl);}; addEventListener('message',event=>{ if(event.source!==parent || event.data.id!==id || event.data.type!=='run' || worker)return; try { blobUrl=URL.createObjectURL(new Blob([${JSON.stringify(workerSource)}],{type:'text/javascript'}));worker=new Worker(blobUrl);worker.onmessage=event=>{stop();send(event.data);};worker.onerror=event=>{stop();send({error:event.message || 'Generator worker failed.'});};workerTimer=setTimeout(()=>{stop();send({error:'Generator stopped after 3 seconds. Check for infinite loops or reduce the number of points.'});},3000);worker.postMessage(event.data.code); } catch(error){send({error:String(error.message || error)});} }); send({type:'ready'});`;
    frame.srcdoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'; img-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"><script>${bootstrap.replace(/<\/script/gi, "<\\/script")}<\/script>`;
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
    };
    const finish = (error?: Error, shapes?: Shape[]) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(shapes!);
    };
    const onMessage = (event: MessageEvent) => {
      if (
        event.source !== frame.contentWindow ||
        !event.data ||
        event.data.id !== id
      )
        return;
      if (event.data.type === "ready") {
        frame.contentWindow?.postMessage({ id, type: "run", code }, "*");
        return;
      }
      if (event.data.error) {
        finish(new Error(String(event.data.error).slice(0, 500)));
        return;
      }
      try {
        const sourceGroup = crypto.randomUUID();
        finish(
          undefined,
          validateProceduralOutput(event.data.shapes).map((shape) => ({
            ...shape,
            source: code,
            sourceGroup,
          })),
        );
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)));
      }
    };
    const timer = window.setTimeout(
      () =>
        finish(
          new Error(
            "Generator stopped after 3 seconds. Check for infinite loops or reduce the number of points.",
          ),
        ),
      3500,
    );
    window.addEventListener("message", onMessage);
    document.body.append(frame);
  });
}
