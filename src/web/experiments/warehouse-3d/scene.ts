import type { Rack } from "./model";

type Vec3 = [number, number, number];
type Point = { x: number; y: number; depth: number };
type Cuboid = { id: string; origin: Vec3; size: Vec3; color: string; binId?: string };
export type Face = { id: string; points: string; depth: number; fill: string; binId?: string };
export type Scene = { faces: Face[]; labels: { id: string; text: string; x: number; y: number }[]; viewBox: string };

const faces = [[0,1,2,3],[4,7,6,5],[0,4,5,1],[3,2,6,7],[0,3,7,4],[1,5,6,2]] as const;
const shades = ["#0f172a","#94a3b8","#334155","#64748b","#475569","#64748b"];
const offsets: Vec3[] = [[0,0,0],[1,0,0],[1,0,1],[0,0,1],[0,1,0],[1,1,0],[1,1,1],[0,1,1]];

export function projectScene(racks: readonly Rack[], yaw: number, zoom: number, matching: ReadonlySet<string>, selectedId: string | null, searching: boolean): Scene {
  const angle = yaw * Math.PI / 180;
  const project = ([x,y,z]: Vec3): Point => {
    const side = x * Math.cos(angle) - z * Math.sin(angle);
    const away = x * Math.sin(angle) + z * Math.cos(angle);
    const tilt = Math.PI / 6;
    return { x: side, y: -y * Math.cos(tilt) + away * Math.sin(tilt), depth: away * Math.cos(tilt) + y * Math.sin(tilt) };
  };
  const boxes: Cuboid[] = [];
  const labels: Scene["labels"] = [];
  const put = (id: string, origin: Vec3, size: Vec3, color: string, binId?: string) => boxes.push({id,origin,size,color,binId});
  // A warehouse floor, aisle gaps and racks. World positions are virtual.
  put("floor", [-12,-4,-12], [372,4,252], "#334155");
  racks.forEach((rack, index) => {
    const x = (index % 3) * 120 + 12;
    const z = Math.floor(index / 3) * 120 + 14;
    for (let level = 0; level <= 3; level++) put(rack.id + "-shelf-" + level, [x,level*31,z], [84,3,58], "#64748b");
    for (const dx of [0,81]) for (const dz of [0,55]) put(rack.id + "-post-" + dx + "-" + dz,[x+dx,0,z+dz],[3,98,3],"#475569");
    rack.bins.forEach((bin, i) => {
      const selected = selectedId === bin.id;
      const color = selected ? "#f59e0b" : searching ? matching.has(bin.id) ? "#22c55e" : "#475569" : "#38bdf8";
      put(bin.id,[x+7+(i%2)*39,4+Math.floor(i/2)*31,z+6],[33,24,44],color,bin.id);
    });
    const label = project([x+42,105,z+29]);
    labels.push({id:rack.id,text:rack.label,x:label.x,y:label.y});
  });
  const projected: Face[] = [];
  const all: Point[] = [];
  for (const box of boxes) {
    const vertices = offsets.map(([dx,dy,dz]) => project([box.origin[0]+dx*box.size[0],box.origin[1]+dy*box.size[1],box.origin[2]+dz*box.size[2]]));
    all.push(...vertices);
    faces.forEach((face, index) => {
      const points = face.map((i) => vertices[i]);
      projected.push({ id: box.id + ":" + index, points: points.map((p) => p.x.toFixed(2)+","+p.y.toFixed(2)).join(" "), depth: points.reduce((n,p)=>n+p.depth,0)/points.length,
        fill: index === 0 ? shades[0] : box.color, binId: box.binId });
    });
  }
  const xs = all.map(p=>p.x), ys = all.map(p=>p.y);
  const minX = Math.min(...xs)-26, maxX = Math.max(...xs)+26;
  const minY = Math.min(...ys)-32, maxY = Math.max(...ys)+24;
  const scale = Math.max(0.75, Math.min(2.5, zoom));
  const w=(maxX-minX)/scale,h=(maxY-minY)/scale;
  const viewBox = [((minX+maxX-w)/2),((minY+maxY-h)/2),w,h].join(" ");
  return {faces:projected.sort((a,b)=>a.depth-b.depth),labels,viewBox};
}
