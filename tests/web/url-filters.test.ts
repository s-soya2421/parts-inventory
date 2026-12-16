import { describe, expect, it } from "vitest";
import { clampPartsPage, clearMixedCategorySpecFilters, clearSearchParamValues, toggleSearchParamValue } from "../../src/web/lib/url-filters";

describe("url filters", () => {
  it("adds multiple tagId values without removing other filters", () => {
    const params = new URLSearchParams("q=uart&tagId=1");
    const next = toggleSearchParamValue(params, "tagId", "2");

    expect(next.get("q")).toBe("uart");
    expect(next.getAll("tagId")).toEqual(["1", "2"]);
  });

  it("removes a selected tagId value", () => {
    const params = new URLSearchParams("tagId=1&tagId=2&stockStatus=low_stock");
    const next = toggleSearchParamValue(params, "tagId", "1");

    expect(next.getAll("tagId")).toEqual(["2"]);
    expect(next.get("stockStatus")).toBe("low_stock");
  });

  it("clears tagId values only", () => {
    const params = new URLSearchParams("categoryId=3&tagId=1&tagId=2");
    const next = clearSearchParamValues(params, "tagId");

    expect(next.getAll("tagId")).toEqual([]);
    expect(next.get("categoryId")).toBe("3");
  });
});

describe("pagination after deletion", () => {
  it("returns to the first page without losing filters", () => {
    const params = new URLSearchParams("page=2&pageSize=50&categoryId=3&tagId=1&tagId=2");
    const next = clampPartsPage(params, 50, 50)!;
    expect(next.get("page")).toBeNull();
    expect(next.get("categoryId")).toBe("3");
    expect(next.getAll("tagId")).toEqual(["1", "2"]);
    expect(params.get("page")).toBe("2");
  });
  it("keeps valid pages and clamps empty results", () => {
    expect(clampPartsPage(new URLSearchParams("page=2"), 51, 50)).toBeNull();
    expect(clampPartsPage(new URLSearchParams("page=3"), 0, 50)?.get("page")).toBeNull();
    expect(clampPartsPage(new URLSearchParams("page=4"), 51, 50)?.get("page")).toBe("2");
  });
});

it("removes hidden mixed-category attribute conditions but preserves other filters", () => {
  const params = new URLSearchParams("categoryId=1&attrs=test&sort=attr_voltage&direction=desc&page=3&tagId=2&q=IC");
  const next = clearMixedCategorySpecFilters(params)!;
  expect(next.toString()).toBe("categoryId=1&tagId=2&q=IC");
  expect(params.has("attrs")).toBe(true);
  expect(clearMixedCategorySpecFilters(new URLSearchParams("categoryId=1&sort=updatedAt"))).toBeNull();
});
