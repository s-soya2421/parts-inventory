export type WarehousePart = {
  id: number;
  modelNumber: string;
  name: string;
  manufacturer?: string | null;
  categoryName: string;
  categoryParentName?: string | null;
  locationId?: number | null;
  locationName?: string | null;
  locationCode?: string | null;
  caseNumber?: string | null;
  stockQuantity: number;
};

export type Bin = { id: string; label: string; parts: WarehousePart[] };
export type Rack = { id: string; label: string; bins: Bin[] };

const clean = (value?: string | null) => value?.trim() || "";
const compare = (a: string, b: string) => a.localeCompare(b, "ja", { numeric: true });
export const RACKS_PER_PAGE = 6;
const BINS_PER_RACK = 6;

export function buildRacks(parts: readonly WarehousePart[]): Rack[] {
  const locations = new Map<string, { label: string; bins: Map<string, Bin> }>();
  for (const part of parts) {
    const name = clean(part.locationName);
    const code = clean(part.locationCode);
    const locationKey = JSON.stringify(part.locationId != null ? ["id", part.locationId] : ["name", name, code]);
    const label = [name, code && code !== name ? code : ""].filter(Boolean).join(" / ") || "保管場所未設定";
    let location = locations.get(locationKey);
    if (!location) {
      location = { label, bins: new Map() };
      locations.set(locationKey, location);
    }
    const caseNumber = clean(part.caseNumber);
    let bin = location.bins.get(caseNumber);
    if (!bin) {
      bin = { id: JSON.stringify([locationKey, caseNumber]), label: caseNumber || "ケース未設定", parts: [] };
      location.bins.set(caseNumber, bin);
    }
    bin.parts.push(part);
  }
  const racks: Rack[] = [];
  for (const [key, location] of [...locations].sort((a, b) => compare(a[1].label, b[1].label) || compare(a[0], b[0]))) {
    const bins = [...location.bins.values()].sort((a, b) => compare(a.label, b.label) || compare(a.id, b.id));
    for (let offset = 0; offset < bins.length; offset += BINS_PER_RACK) {
      racks.push({ id: JSON.stringify([key, offset]), label: location.label + (bins.length > BINS_PER_RACK ? " (" + (offset / BINS_PER_RACK + 1) + ")" : ""), bins: bins.slice(offset, offset + BINS_PER_RACK) });
    }
  }
  return racks;
}

export function matchesPart(part: WarehousePart, query: string): boolean {
  const words = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const fields = [part.modelNumber, part.name, part.manufacturer, part.categoryParentName, part.categoryName, part.locationName, part.locationCode, part.caseNumber]
    .filter(Boolean).join(" ").toLocaleLowerCase();
  return words.every((word) => fields.includes(word));
}

export function matchingBinIds(racks: readonly Rack[], query: string): Set<string> {
  return new Set(racks.flatMap((rack) => rack.bins.filter((bin) => bin.parts.some((part) => matchesPart(part, query))).map((bin) => bin.id)));
}
