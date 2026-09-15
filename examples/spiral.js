// Paste into Procedural lab. Coordinates are millimeters, with Y pointing up.
const points = [];
for (let i = 0; i <= 1600; i++) {
  const t = (i / 1600) * Math.PI * 12;
  const r = 3 + (i / 1600) * 50;
  points.push([150 + r * Math.cos(t), 100 + r * Math.sin(t)]);
}
path(points, { name: "My spiral" });
circle(150, 100, 60, { name: "Border" });
