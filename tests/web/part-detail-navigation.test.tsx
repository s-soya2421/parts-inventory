// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import type { PartDetail } from "../../src/shared/types";
import { PartDetailPage } from "../../src/web/routes/PartDetailPage";
import { apiClient } from "../../src/web/lib/api-client";

vi.mock("../../src/web/lib/api-client", () => ({ apiClient: { getPart: vi.fn(), deletePart: vi.fn() } }));
vi.mock("../../src/web/components/parts/StockAdjuster", () => ({ StockAdjuster: () => null }));
vi.mock("../../src/web/components/parts/PartProjectsPanel", () => ({ PartProjectsPanel: () => null }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

function part(id: number): PartDetail {
  return { id, categoryId: 1, categoryName: "IC", categorySlug: "ic", modelNumber: "Part-" + id,
    name: "Part-" + id, stockQuantity: 1, lowStockThreshold: 0, searchText: "", createdAt: "2026-01-01",
    updatedAt: "2026-01-01", attributes: [], tags: [], alternatives: [], movements: [] } as PartDetail;
}
it("never exposes the previous part's delete action after navigation fails", async () => {
  vi.mocked(apiClient.getPart).mockImplementation(async (id) => {
    if (id === 1) return part(1);
    throw new Error("部品が見つかりません");
  });
  render(<MemoryRouter initialEntries={["/parts/1"]}><Link to="/parts/2">次の部品</Link><Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes></MemoryRouter>);
  await screen.findByRole("heading", {name:"Part-1"});
  fireEvent.click(screen.getByRole("link", {name:"次の部品"}));
  expect(screen.queryByRole("button", {name:"削除"})).toBeNull();
  await screen.findByText("部品が見つかりません");
  expect(screen.queryByRole("heading", {name:"Part-1"})).toBeNull();
  expect(apiClient.deletePart).not.toHaveBeenCalled();
});
it("ignores a late response from the previous route", async () => {
  let finish: (value: PartDetail) => void = () => {};
  vi.mocked(apiClient.getPart).mockImplementation((id) => id === 1 ? new Promise<PartDetail>((resolve) => { finish = resolve; }) : Promise.resolve(part(2)));
  render(<MemoryRouter initialEntries={["/parts/1"]}><Link to="/parts/2">次の部品</Link><Routes><Route path="/parts/:id" element={<PartDetailPage />} /></Routes></MemoryRouter>);
  await waitFor(() => expect(apiClient.getPart).toHaveBeenCalledWith(1));
  fireEvent.click(screen.getByRole("link", {name:"次の部品"}));
  await screen.findByRole("heading", {name:"Part-2"});
  finish(part(1));
  await waitFor(() => expect(screen.queryByRole("heading", {name:"Part-1"})).toBeNull());
});
