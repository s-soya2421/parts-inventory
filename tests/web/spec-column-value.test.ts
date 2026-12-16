import { describe, expect, it } from "vitest";
import type { AttributeDefinition, PartSummary } from "../../src/shared/types";
import { resolveSpecColumnValue } from "../../src/web/lib/spec-column-value";

const def: AttributeDefinition = { id: 1, categoryId: 1, key: "package", label: "パッケージ", dataType: "text", isSearchable: true, sortOrder: 0, createdAt: "", updatedAt: "" };
const base: PartSummary = { id: 1, categoryId: 1, categoryName: "抵抗", categorySlug: "resistor", modelNumber: "R1", name: "R1", stockQuantity: 1, lowStockThreshold: 0, searchText: "", createdAt: "", updatedAt: "", attributes: [], tags: [] };
const typed = { id: 1, partId: 1, attributeDefinitionId: 1, key: "package", label: "パッケージ", valueText: "0603", displayValue: "0603" };
describe("specification column values", () => {
  it("prefers the exact definition ID, then displays older stored attributes when typed values are absent", () => {
    const p = {...base, attributeValues:[typed], attributes:[{key:"package",value:"0805"}]};
    expect(resolveSpecColumnValue(p,def,false)).toEqual({display:"0603",sort:"0603"});
    expect(resolveSpecColumnValue({...p,attributeValues:[]},def,false)).toEqual({display:"0805",sort:"0805"});
  });
  it("matches a child's equivalent key and label but never a different or ambiguous specification", () => {
    const p = {...base,categoryId:2,attributeValues:[{...typed,attributeDefinitionId:2}]};
    expect(resolveSpecColumnValue(p,def,true)).toEqual({display:"0603",sort:"0603"});
    expect(resolveSpecColumnValue(p,def,false)).toBeNull();
    expect(resolveSpecColumnValue({...p,attributeValues:[{...typed,attributeDefinitionId:2,label:"別項目"}]},def,true)).toBeNull();
    expect(resolveSpecColumnValue({...p,attributeValues:[{...typed,attributeDefinitionId:2},{...typed,attributeDefinitionId:3}]},def,true)).toBeNull();
  });
  it("preserves zero, units and real missing values", () => {
    const d = {...def,dataType:"number" as const,unit:"Ω"};
    expect(resolveSpecColumnValue({...base,attributes:[{key:"package",value:"0",unit:"Ω"}]},d,false)).toEqual({display:"0Ω",sort:0});
    expect(resolveSpecColumnValue({...base,categoryId:2,attributeValues:[{...typed,attributeDefinitionId:2,valueText:"10",valueNumber:10,displayValue:"10kΩ",unit:"kΩ"}]},d,true)).toEqual({display:"10kΩ",sort:null});
    expect(resolveSpecColumnValue(base,d,false)).toBeNull();
  });
});
