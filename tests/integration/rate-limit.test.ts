import { describe, expect, it, vi } from "vitest";
import { authHeader, createTestClient } from "./harness";

const allow = () => ({ limit: vi.fn(async () => ({ success: true })) });
const deny = () => ({ limit: vi.fn(async () => ({ success: false })) });

describe("edge rate limiting", () => {
  it("rejects exhausted entry buckets even with correct credentials", async () => {
    const entry = deny();
    const client = createTestClient({ ENTRY_LIMITER: entry });
    const attempts: HeadersInit[] = [{ "cf-connecting-ip": "192.0.2.1" }, { "cf-connecting-ip": "192.0.2.1", authorization: "" }];
    for (const headers of attempts) {
      const res = await client.raw("/api/health", { headers });
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.headers.has("www-authenticate")).toBe(false);
    }
    expect(entry.limit).toHaveBeenCalledWith({ key: "192.0.2.1" });
  });

  it("counts only rejected credential submissions and returns 429 after 15 failures", async () => {
    const counts = new Map<string, number>();
    const failures = { limit: vi.fn(async ({ key }: { key: string }) => {
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return { success: count <= 15 };
    }) };
    const client = createTestClient({ ENTRY_LIMITER: allow(), AUTH_FAILURE_LIMITER: failures });
    const ip = "192.0.2.1";
    const bad = { "cf-connecting-ip": ip, authorization: authHeader("inventory", "wrong") };
    expect((await client.raw("/api/health", { headers: { "cf-connecting-ip": ip, authorization: "" } })).status).toBe(401);
    expect(failures.limit).not.toHaveBeenCalled();
    for (let i = 0; i < 15; i++) {
      expect((await client.raw("/api/health", { headers: bad })).status).toBe(401);
    }
    const blocked = await client.raw("/api/health", { headers: bad });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBe("60");
    expect(blocked.headers.has("www-authenticate")).toBe(false);
    expect((await client.raw("/api/health", { headers: { "cf-connecting-ip": ip } })).status).toBe(200);
    expect((await client.raw("/api/logout", { method: "POST", headers: { "cf-connecting-ip": ip } })).status).toBe(401);
    expect((await client.raw("/api/logout", { method: "POST", headers: { "cf-connecting-ip": ip, authorization: "" } })).status).toBe(401);
    expect(failures.limit).toHaveBeenCalledTimes(16);
    expect((await client.raw("/api/health", { headers: { ...bad, "cf-connecting-ip": "192.0.2.2" } })).status).toBe(401);
    expect(failures.limit).toHaveBeenLastCalledWith({ key: "192.0.2.2" });
  });

  it("counts malformed supplied authorization and rejects failure-limiter outages", async () => {
    const failures = allow();
    const client = createTestClient({ ENTRY_LIMITER: allow(), AUTH_FAILURE_LIMITER: failures });
    expect((await client.raw("/api/health", { headers: { authorization: "Basic not-base64" } })).status).toBe(401);
    expect(failures.limit).toHaveBeenCalledTimes(1);
    const missing = createTestClient({ RATE_LIMIT_REQUIRED: "true", ENTRY_LIMITER: allow() });
    expect((await missing.raw("/api/health", { headers: { authorization: authHeader("inventory", "wrong") } })).status).toBe(503);
    const unavailable = createTestClient({ ENTRY_LIMITER: allow(), AUTH_FAILURE_LIMITER: { limit: async () => { throw new Error("unavailable"); } } });
    expect((await unavailable.raw("/api/health", { headers: { authorization: authHeader("inventory", "wrong") } })).status).toBe(503);
  });

  it("does not consume write quota for unauthenticated or cross-site requests", async () => {
    const write = allow();
    const client = createTestClient({ ENTRY_LIMITER: allow(), WRITE_LIMITER: write });
    expect((await client.raw("/api/categories", { method: "POST", headers: { authorization: "" }, body: "{}" })).status).toBe(401);
    expect((await client.raw("/api/categories", { method: "POST", headers: { origin: "https://example.invalid" }, body: "{}" })).status).toBe(403);
    expect(write.limit).not.toHaveBeenCalled();
  });

  it("rejects writes before mutation but allows ordinary reads and logout", async () => {
    const write = deny();
    const client = createTestClient({ ENTRY_LIMITER: allow(), WRITE_LIMITER: write });
    expect((await client.raw("/api/categories", { method: "POST", body: JSON.stringify({ name: "Blocked" }) })).status).toBe(429);
    const { body } = await client.request("/api/categories");
    expect(body.data.some((row: { name: string }) => row.name === "Blocked")).toBe(false);
    expect((await client.raw("/api/logout", { method: "POST" })).status).toBe(401);
    expect(write.limit).toHaveBeenCalledTimes(1);
  });

  it("rejects costly imports and exports before processing", async () => {
    const heavy = deny(), write = allow();
    const client = createTestClient({ ENTRY_LIMITER: allow(), HEAVY_LIMITER: heavy, WRITE_LIMITER: write });
    expect((await client.raw("/api/import/parts", { method: "POST", body: "{}" })).status).toBe(429);
    expect((await client.raw("/api/export/parts")).status).toBe(429);
    expect(write.limit).not.toHaveBeenCalled();
    expect((await client.raw("/api/health")).status).toBe(200);
  });

  it("fails closed when a required limiter is absent or unavailable", async () => {
    const absent = createTestClient({ RATE_LIMIT_REQUIRED: "true" });
    expect((await absent.raw("/api/health")).status).toBe(503);
    const unavailable = createTestClient({ ENTRY_LIMITER: { limit: async () => { throw new Error("unavailable"); } } });
    expect((await unavailable.raw("/api/health")).status).toBe(503);
  });

  it("allows regular operations with all required bindings", async () => {
    const client = createTestClient({ RATE_LIMIT_REQUIRED: "true", ENTRY_LIMITER: allow(), AUTH_FAILURE_LIMITER: allow(), WRITE_LIMITER: allow(), HEAVY_LIMITER: allow() });
    expect((await client.raw("/api/health")).status).toBe(200);
    expect((await client.raw("/api/categories", { method: "POST", body: JSON.stringify({ name: "Allowed" }) })).status).toBe(201);
  });
});
