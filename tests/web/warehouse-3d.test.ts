import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { buildRacks, matchingBinIds, matchesPart, type WarehousePart } from "../../src/web/experiments/warehouse-3d/model";
import { MAX_PARTS, readWarehouse } from "../../src/web/experiments/warehouse-3d/reader";
import { projectScene } from "../../src/web/experiments/warehouse-3d/scene";

const part = (id: number, overrides: Partial<WarehousePart> = {}): WarehousePart => ({
  id, modelNumber: "P-"+id, name: "Part", categoryName: "DCDC", categoryParentName: "IC", stockQuantity: 3,
  locationId: 1, locationName: "棚A", caseNumber: "C1", ...overrides,
});
afterEach(()=>vi.unstubAllGlobals());

describe("isolated 3D warehouse", () => {
  it("groups by location identity and case, handles unset locations and never mutates source", () => {
    const items = Object.freeze([Object.freeze(part(1)),Object.freeze(part(2)),Object.freeze(part(3,{locationId:2})),Object.freeze(part(4,{locationId:null,locationName:null,caseNumber:null}))]);
    const racks=buildRacks(items);
    expect(racks).toHaveLength(3);
    expect(racks.flatMap(r=>r.bins).map(b=>b.parts.length).sort()).toEqual([1,1,2]);
    expect(racks.some(r=>r.label==="保管場所未設定")).toBe(true);
    expect(items[0].caseNumber).toBe("C1");
    expect(buildRacks([...items].reverse()).map(r=>r.id)).toEqual(racks.map(r=>r.id));
  });
  it("finds parts by parent category, model and case and highlights only matching bins", () => {
    const racks=buildRacks([part(1),part(2,{caseNumber:"C2",categoryParentName:"Other"})]);
    expect(matchesPart(part(1),"IC P-1")).toBe(true);
    const ids=matchingBinIds(racks,"IC C1");
    expect(ids.size).toBe(1);
    const a=projectScene(racks,35,1,ids,null,true),b=projectScene(racks,120,1.5,ids,null,true);
    expect(a.faces.some(f=>f.binId&&ids.has(f.binId)&&f.fill==="#22c55e")).toBe(true);
    expect(a.viewBox).not.toBe(b.viewBox);
    expect(a.faces.every(f=>!f.points.includes("NaN"))).toBe(true);
  });
  it("uses only bounded same-origin GETs, discards irrelevant data and signals truncation", async () => {
    let page=0;
    const fetchMock=vi.fn(async()=> {
      const data=Array.from({length:200},(_,i)=>({...part(++page),memo:"private",ignored:i}));
      return new Response(JSON.stringify({data,total:1200}),{status:200});
    });
    vi.stubGlobal("fetch",fetchMock);
    const result=await readWarehouse(new AbortController().signal);
    expect(result.parts).toHaveLength(MAX_PARTS);
    expect(result.limited).toBe(true);
    expect(result.parts[0]).not.toHaveProperty("memo");
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/^\/api\/parts\?/),expect.objectContaining({method:"GET",credentials:"same-origin",cache:"no-store"}));
  });
  it("fails on invalid response and stops after abort", async () => {
    const fetchMock=vi.fn(async()=>new Response(JSON.stringify({data:[{id:1}],total:1}),{status:200}));
    vi.stubGlobal("fetch",fetchMock);
    await expect(readWarehouse(new AbortController().signal)).rejects.toThrow();
    const request=new AbortController();request.abort();
    await expect(readWarehouse(request.signal)).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("keeps experiment registration lazy and outside worker/data modules", () => {
    const route=readFileSync(new URL("../../src/web/experiments/warehouse-3d/route.tsx",import.meta.url),"utf8");
    const app=readFileSync(new URL("../../src/web/App.tsx",import.meta.url),"utf8");
    expect(route).toContain('lazy(() => import("./WarehousePage"))');
    expect(app).toContain('path="/experiments/warehouse-3d"');
    expect(route).toContain("ExperimentBoundary");
  });
});
