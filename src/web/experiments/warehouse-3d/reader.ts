import type { WarehousePart } from "./model";

export const MAX_PARTS = 1000;
const PAGE_SIZE = 200;
export type Snapshot = { parts: WarehousePart[]; total: number; limited: boolean };

function project(value: unknown): WarehousePart {
  if (!value || typeof value !== "object") throw new Error("在庫データの形式が不正です。");
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "number" || !Number.isSafeInteger(row.id) || row.id <= 0 ||
      typeof row.modelNumber !== "string" || typeof row.name !== "string" ||
      typeof row.categoryName !== "string" || typeof row.stockQuantity !== "number" || !Number.isFinite(row.stockQuantity)) {
    throw new Error("在庫データの形式が不正です。");
  }
  const optional = (key: string) => typeof row[key] === "string" ? row[key] : null;
  return {
    id: row.id, modelNumber: row.modelNumber, name: row.name, categoryName: row.categoryName, stockQuantity: row.stockQuantity,
    categoryParentName: optional("categoryParentName"), manufacturer: optional("manufacturer"),
    locationId: typeof row.locationId === "number" && Number.isSafeInteger(row.locationId) ? row.locationId : null,
    locationName: optional("locationName"), locationCode: optional("locationCode"), caseNumber: optional("caseNumber"),
  };
}

// Separate read-only transport: never change the shared API client's cache or state.
// Bounded sequential requests, no polling, no retry, no external origin.
export async function readWarehouse(signal: AbortSignal): Promise<Snapshot> {
  const parts = new Map<number, WarehousePart>();
  let total = 0;
  for (let page = 1; page <= MAX_PARTS / PAGE_SIZE; page++) {
    signal.throwIfAborted();
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE), archived: "active", sort: "createdAt", direction: "asc" });
    const response = await fetch("/api/parts?" + params.toString(), { method: "GET", credentials: "same-origin", cache: "no-store", redirect: "error", signal });
    if (!response.ok) throw new Error("在庫を読み込めませんでした (HTTP " + response.status + ")。");
    const body: unknown = await response.json();
    if (!body || typeof body !== "object") throw new Error("在庫データの形式が不正です。");
    const data = body as Record<string, unknown>;
    if (!Array.isArray(data.data) || data.data.length > PAGE_SIZE || typeof data.total !== "number" || !Number.isSafeInteger(data.total) || data.total < 0) {
      throw new Error("在庫データの形式が不正です。");
    }
    total = data.total;
    for (const row of data.data) {
      const part = project(row);
      parts.set(part.id, part);
    }
    if (data.data.length < PAGE_SIZE || page * PAGE_SIZE >= total) break;
  }
  return { parts: [...parts.values()], total, limited: parts.size < total };
}
