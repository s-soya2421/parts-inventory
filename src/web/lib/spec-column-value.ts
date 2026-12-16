import type { AttributeDefinition, PartSummary } from "@shared/types";

type SpecValue = { display: string; sort: string | number | null };

function text(value: unknown): string | null {
  return value == null || String(value).trim() === "" ? null : String(value);
}
function numeric(value: unknown): number | null {
  const raw = text(value);
  if (raw === null) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

// Definition IDs are category-local. On a parent's aggregate view a child may
// use a different ID for the same specification. Never merge arbitrary labels:
// only an unambiguous exact key AND label match may bridge categories.
export function resolveSpecColumnValue(part: PartSummary, definition: AttributeDefinition, mixed: boolean): SpecValue | null {
  const values = part.attributeValues ?? [];
  const exact = values.find(v => v.attributeDefinitionId === definition.id);
  const crossCategory = mixed && part.categoryId !== definition.categoryId;
  const matches = values.filter(v => v.key === definition.key && (!crossCategory || v.label === definition.label));
  const typed = exact ?? (crossCategory && matches.length === 1 ? matches[0] : undefined);
  if (typed) {
    const raw = text(typed.valueText) ?? text(typed.valueNumber);
    const display = text(typed.displayValue) ?? (raw === null ? null : raw + (typed.unit ?? ""));
    if (display !== null) {
      const number = numeric(typed.valueNumber) ?? numeric(raw);
      const compatibleUnit = !crossCategory || (typed.unit ?? "") === (definition.unit ?? "");
      return { display, sort: definition.dataType === "number" ? (compatibleUnit ? number : null) : (raw ?? display) };
    }
  }
  // Older imported rows may still only contain the legacy attributes collection.
  const legacy = (part.attributes ?? []).filter(v => v.key === definition.key && (!crossCategory || v.label === definition.label));
  if (legacy.length !== 1) return null;
  const value = legacy[0], raw = text(value.value);
  if (raw === null) return null;
  const compatibleUnit = !crossCategory || (value.unit ?? "") === (definition.unit ?? "");
  return { display: raw + (value.unit ?? ""), sort: definition.dataType === "number" ? (compatibleUnit ? numeric(raw) : null) : raw };
}
