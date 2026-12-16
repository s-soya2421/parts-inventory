// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AttributeDefinition, CategoryListHeader, PartSummary } from "../../src/shared/types";
import { PartsListPage } from "../../src/web/routes/PartsListPage";
import { apiClient } from "../../src/web/lib/api-client";

vi.mock("../../src/web/lib/api-client", () => ({
  apiClient: {
    listParts: vi.fn(), listCategories: vi.fn(), listCategoryHeaders: vi.fn(),
    listTags: vi.fn(), listStatuses: vi.fn(), getPartsStats: vi.fn(), deletePart: vi.fn(),
    permanentlyDeletePart: vi.fn(), restorePart: vi.fn(), bulkArchiveParts: vi.fn(), bulkUpdateParts: vi.fn(),
  },
}));

const part = (id: number): PartSummary => ({
  id, categoryId: 1, categoryName: "IC", categorySlug: "ic", modelNumber: `Part-${id}`, name: `Part-${id}`,
  stockQuantity: 2, lowStockThreshold: 0, searchText: "", createdAt: "2026-01-01", updatedAt: "2026-01-01",
  attributes: [], tags: [],
});
function LocationProbe() {
  const { search } = useLocation();
  return <output data-testid="location">{search}</output>;
}
function mount(url: string) {
  render(<MemoryRouter initialEntries={[url]}><PartsListPage /><LocationProbe /></MemoryRouter>);
}
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(apiClient.listCategories).mockResolvedValue([{ id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" }]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([]);
  vi.mocked(apiClient.listTags).mockResolvedValue([]);
  vi.mocked(apiClient.listStatuses).mockResolvedValue([]);
  vi.mocked(apiClient.getPartsStats).mockResolvedValue({ totalValue: 0, totalStock: 2, count: 1, valuedCount: 0 });
});
afterEach(cleanup);
describe("parts list deletion", () => {
  it("reloads and clamps the last page while preserving category filter", async () => {
    let deleted = false;
    vi.mocked(apiClient.listParts).mockImplementation(async (params) => {
      const page = Number(params.get("page") ?? "1");
      const pageSize = Number(params.get("pageSize") ?? "50");
      return { items: page === 2 ? (deleted ? [] : [part(51)]) : [part(1)], total: deleted ? 50 : 51, page, pageSize };
    });
    vi.mocked(apiClient.deletePart).mockImplementation(async () => { deleted = true; return { ok: true }; });
    mount("/parts?page=2&pageSize=50&categoryId=1");
    const buttons = await screen.findAllByRole("button", { name: /^削除$/ });
    fireEvent.click(buttons[0]);
    await waitFor(() => {
      const params = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
      expect(params.get("page")).toBeNull();
      expect(params.get("categoryId")).toBe("1");
    });
    expect(apiClient.deletePart).toHaveBeenCalledWith(51);
    await waitFor(() => expect(screen.getAllByRole("link", { name: "Part-1" }).length).toBeGreaterThan(0));
  });
  it("preserves the row and reports the API error when deletion fails", async () => {
    vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
    vi.mocked(apiClient.deletePart).mockRejectedValue(new Error("関連データの制約"));
    mount("/parts?categoryId=1");
    const buttons = await screen.findAllByRole("button", { name: /^削除$/ });
    fireEvent.click(buttons[0]);
    expect((await screen.findByRole("alert")).textContent).toContain("関連データの制約");
    expect(screen.getAllByRole("button", { name: /^削除$/ }).length).toBeGreaterThan(0);
  });
});

it("shows parent / child in both desktop and mobile part rows", async () => {
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [{ ...part(1), categoryId: 2, categoryName: "DCDCコンバータ", categoryParentName: "IC" }], total: 1, page: 1, pageSize: 50 });
  mount("/parts");
  await waitFor(() => expect(screen.getAllByText("IC / DCDCコンバータ").length).toBeGreaterThanOrEqual(2));
  expect(screen.getAllByTitle("IC / DCDCコンバータ")).toHaveLength(2);
});

it("uses the existing category filter when selecting from the sidebar", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 100, page: 2, pageSize: 50 });
  mount("/parts?page=2&categoryId=1&q=test");
  const child = await screen.findByRole("button", { name: "DCDCコンバータ" });
  fireEvent.click(child);
  await waitFor(() => {
    const params = new URLSearchParams(screen.getByTestId("location").textContent ?? "");
    expect(params.get("categoryId")).toBe("2");
    expect(params.get("page")).toBeNull();
    expect(params.get("q")).toBe("test");
  });
});

function specHeader(categoryId: number, id: number, label: string, isVisible = true): CategoryListHeader {
  const attributeDefinition: AttributeDefinition = {
    id, categoryId, key: "spec_" + id, label, dataType: "text",
    isSearchable: true, sortOrder: id, createdAt: "", updatedAt: "",
  };
  return { id, categoryId, attributeDefinitionId: id, attributeDefinition, label, sortOrder: id, isVisible };
}
function builtinHeader(categoryId: number, label: string, isVisible = true): CategoryListHeader {
  return { categoryId, fieldKey: "modelNumber", label, sortOrder: 0, isVisible };
}
it("uses only the selected category's visible configured columns and preserves parent/child filtering", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 3, name: "抵抗", slug: "resistor", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockImplementation(async id => {
    if (id === 1) return [builtinHeader(1, "親の型番"), specHeader(1, 11, "親専用仕様"), specHeader(1, 12, "非表示の親仕様", false)];
    if (id === 2) return [builtinHeader(2, "子の型番"), specHeader(2, 21, "子専用仕様"), specHeader(2, 22, "非表示の子仕様", false)];
    return [];
  });
  vi.mocked(apiClient.listParts).mockImplementation(async params => ({
    items: [{ ...part(1), categoryId: 2, categoryName: "DCDCコンバータ", categoryParentName: "IC" }],
    total: 1, page: Number(params.get("page") ?? "1"), pageSize: Number(params.get("pageSize") ?? "50"),
  }));
  mount("/parts?categoryId=1");
  await screen.findByRole("columnheader", { name: /親専用仕様/ });
  expect(screen.getByRole("columnheader", { name: /親の型番/ })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: /非表示の親仕様|子専用仕様|メーカー/ })).toBeNull();
  expect(apiClient.listCategoryHeaders).not.toHaveBeenCalledWith(2);
  fireEvent.click(screen.getByRole("button", { name: "DCDCコンバータ" }));
  await screen.findByRole("columnheader", { name: /子専用仕様/ });
  expect(screen.getByRole("columnheader", { name: /子の型番/ })).toBeTruthy();
  expect(screen.queryByRole("columnheader", { name: /親専用仕様|非表示の子仕様/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /^IC$/ }));
  await screen.findByRole("columnheader", { name: /親専用仕様/ });
  expect(screen.queryByRole("columnheader", { name: /子専用仕様/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "抵抗" }));
  await screen.findByRole("columnheader", { name: /メーカー/ });
  expect(screen.queryByRole("columnheader", { name: /親専用仕様|子専用仕様/ })).toBeNull();
});
it("keeps default columns for an unconfigured parent without inheriting child headers", async () => {
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { id: 1, name: "IC", slug: "ic", sortOrder: 0, createdAt: "", updatedAt: "" },
    { id: 2, parentId: 1, name: "DCDCコンバータ", slug: "dcdc", sortOrder: 0, createdAt: "", updatedAt: "" },
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockImplementation(async id => id === 2 ? [specHeader(2, 21, "子専用仕様")] : []);
  vi.mocked(apiClient.listParts).mockResolvedValue({ items: [part(1)], total: 1, page: 1, pageSize: 50 });
  mount("/parts?categoryId=1");
  await screen.findByRole("columnheader", { name: /メーカー/ });
  expect(screen.queryByRole("columnheader", { name: /子専用仕様/ })).toBeNull();
  expect(apiClient.listCategoryHeaders).not.toHaveBeenCalledWith(2);
});

it("shows parent and child specification values and toggles mixed-category sorting", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    {...base,id:1,name:"抵抗",slug:"resistor"},
    {...base,id:2,parentId:1,name:"表面実装抵抗",slug:"smd"},
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockResolvedValue([builtinHeader(1,"型番"),specHeader(1,11,"パッケージ")]);
  const rows: PartSummary[] = [
    {...part(1),attributeValues:[{id:1,partId:1,attributeDefinitionId:11,key:"spec_11",label:"パッケージ",valueText:"1206",displayValue:"1206"}]},
    {...part(2),categoryId:2,attributeValues:[{id:2,partId:2,attributeDefinitionId:22,key:"spec_11",label:"パッケージ",valueText:"0603",displayValue:"0603"}]},
    {...part(3),attributes:[{key:"spec_11",value:"0805"}]},
    part(4),
  ];
  vi.mocked(apiClient.listParts).mockResolvedValue({items:rows,total:4,page:1,pageSize:50});
  mount("/parts?categoryId=1");
  const heading = await screen.findByRole("columnheader",{name:/パッケージ/});
  const order = () => within(screen.getByRole("table")).getAllByRole("link",{name:/^Part-/}).map(el=>el.textContent);
  const table = within(screen.getByRole("table"));
  expect(table.getByText("0603")).toBeTruthy();
  expect(table.getByText("0805")).toBeTruthy();
  fireEvent.click(within(heading).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-2","Part-3","Part-1","Part-4"]));
  fireEvent.click(within(screen.getByRole("columnheader",{name:/パッケージ/})).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-1","Part-3","Part-2","Part-4"]));
  fireEvent.click(within(screen.getByRole("columnheader",{name:/パッケージ/})).getByRole("button"));
  await waitFor(()=>expect(order()).toEqual(["Part-1","Part-2","Part-3","Part-4"]));
});
