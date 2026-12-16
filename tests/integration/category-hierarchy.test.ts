import { describe, expect, it } from "vitest";
import { createTestClient } from "./harness";

describe("category hierarchy and part deletion", () => {
  it("creates a child, includes its parts in parent results and protects the parent", async () => {
    const client = createTestClient();
    const parent = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Hierarchy parent" }) });
    expect(parent.response.status).toBe(201);
    const parentId = parent.body.data.id;
    const child = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Hierarchy child", parentId }) });
    expect(child.response.status).toBe(201);
    const childId = child.body.data.id;
    expect(child.body.data.parentId).toBe(parentId);
    const invalid = await client.request("/api/categories", { method: "POST", body: JSON.stringify({ name: "Third level", parentId: childId }) });
    expect(invalid.response.status).toBe(400);
    const cycle = await client.request(`/api/categories/${parentId}`, { method: "PUT", body: JSON.stringify({ name: "Hierarchy parent", parentId: childId }) });
    expect(cycle.response.status).toBe(400);
    const blocked = await client.request(`/api/categories/${parentId}`, { method: "DELETE" });
    expect(blocked.response.status).toBe(409);
    const part = await client.request("/api/parts", { method: "POST", body: JSON.stringify({ categoryId: childId, modelNumber: "HIER-1", name: "Test part", stockQuantity: 3 }) });
    expect(part.response.status).toBe(201);
    const id = part.body.data.id;
    const list = await client.request(`/api/parts?categoryId=${parentId}`);
    expect(list.body.data.map((item: { id: number }) => item.id)).toContain(id);
    const categories = await client.request("/api/categories");
    expect(categories.body.data.find((item: { id: number }) => item.id === parentId).partCount).toBe(1);
    const archived = await client.request(`/api/parts/${id}`, { method: "DELETE" });
    expect(archived.response.status).toBe(200);
    const active = await client.request(`/api/parts?categoryId=${parentId}`);
    expect(active.body.data).toHaveLength(0);
    const archivedList = await client.request(`/api/parts?categoryId=${parentId}&archived=archived`);
    expect(archivedList.body.data).toHaveLength(1);
    const permanent = await client.request(`/api/parts/${id}/permanent`, { method: "DELETE" });
    expect(permanent.response.status).toBe(200);
    const gone = await client.request(`/api/parts/${id}`);
    expect(gone.response.status).toBe(404);
  });
});
