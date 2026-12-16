// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CategoryListHeader, PartSummary } from "../../src/shared/types";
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
  return { categoryId, attributeDefinitionId: id, label, sortOrder: id, isVisible,
    attributeDefinition: { id, categoryId, key: "spec"+id, label, dataType: "text", isSearchable: true, sortOrder: id, createdAt: "", updatedAt: "" } };
}
it("uses selected category settings without merging descendant columns", async () => {
  const base = { sortOrder: 0, createdAt: "", updatedAt: "" };
  vi.mocked(apiClient.listCategories).mockResolvedValue([
    { ...base, id: 1, name: "IC", slug: "ic" },
    { ...base, id: 2, name: "DCDC", slug: "dcdc", parentId: 1 },
    { ...base, id: 3, name: "抵抗", slug: "resistor" },
  ]);
  vi.mocked(apiClient.listCategoryHeaders).mockImplementation(async id => {
    const common: CategoryListHeader = { categoryId: id, fieldKey: "modelNumber", label: "型番", sortOrder: 0, isVisible: true };
    const labels: Record<number, string> = { 1: "親の仕様", 2: "出力電圧", 3: "抵抗値" };
    return [common, specHeader(id, id*10, labels[id]), specHeader(id, id*10+1, "非表示仕様", false)];
  });
  vi.mocked(apiClient.listParts).mockImplementation(async params => {
    const id = Number(params.get("categoryId")) || 1;
    const rows = id===1 ? [part(1), {...part(2),categoryId:2,categoryName:"DCDC"}] : [{...part(id),categoryId:id}];
    return {items:rows,total:rows.length,page:1,pageSize:50};
  });
  mount("/parts?categoryId=1");
  const headers=()=>within(screen.getByRole("table")).getAllByRole("columnheader").map(el=>el.textContent??"").join(" ");
  await waitFor(()=>expect(headers()).toContain("親の仕様"));
  expect(headers()).not.toMatch(/出力電圧|抵抗値|非表示仕様/);
  expect(within(screen.getByRole("table")).getByRole("link",{name:"Part-2"})).toBeTruthy();
  expect(apiClient.listCategoryHeaders).not.toHaveBeenCalledWith(2);
  fireEvent.click(screen.getByRole("button",{name:"DCDC"}));
  await waitFor(()=>expect(headers()).toContain("出力電圧"));
  expect(headers()).not.toMatch(/親の仕様|抵抗値|非表示仕様/);
  fireEvent.click(screen.getByRole("button",{name:"抵抗"}));
  await waitFor(()=>expect(headers()).toContain("抵抗値"));
  expect(headers()).not.toMatch(/親の仕様|出力電圧|非表示仕様/);
  fireEvent.click(screen.getByRole("button",{name:"全カテゴリ"}));
  await waitFor(()=>expect(headers()).toContain("カテゴリ"));
  expect(headers()).not.toMatch(/親の仕様|出力電圧|抵抗値|非表示仕様/);
});
