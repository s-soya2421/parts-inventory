// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PartSummary } from "../../src/shared/types";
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
    const buttons = await screen.findAllByRole("button", { name: "削除", exact: true });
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
    const buttons = await screen.findAllByRole("button", { name: "削除", exact: true });
    fireEvent.click(buttons[0]);
    expect((await screen.findByRole("alert")).textContent).toContain("関連データの制約");
    expect(screen.getAllByRole("button", { name: "削除", exact: true }).length).toBeGreaterThan(0);
  });
});
