import { createMiddleware } from "hono/factory";
import type { Context } from "hono";
import type { Env, RequestLimiter } from "../types";

async function check(c: Context<Env>, limiter: RequestLimiter | undefined, key: string): Promise<Response | undefined> {
  if (!limiter) {
    if (c.env.RATE_LIMIT_REQUIRED === "true") {
      return c.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Service temporarily unavailable." } }, 503);
    }
    // Local/in-memory test environments and legacy preview configs may lack the binding.
    return;
  }
  try {
    if ((await limiter.limit({ key })).success) return;
  } catch {
    return c.json({ error: { code: "RATE_LIMIT_UNAVAILABLE", message: "Service temporarily unavailable." } }, 503);
  }
  c.header("Retry-After", "60");
  return c.json({ error: { code: "RATE_LIMITED", message: "Too many requests. Please retry shortly." } }, 429);
}

// Every incoming request is counted before checking credentials. A valid guess
// cannot bypass an exhausted bucket. Only trust Cloudflare's connecting IP.
export const limitEntry = createMiddleware<Env>(async (c, next) => {
  const blocked = await check(c, c.env.ENTRY_LIMITER, c.req.header("cf-connecting-ip") || "unknown");
  if (blocked) return blocked;
  await next();
});

// Count only rejected credential submissions; the initial browser challenge,
// successful authentication and a credential-free logout retry are not failures.
export function limitAuthFailure(c: Context<Env>): Promise<Response | undefined> {
  return check(c, c.env.AUTH_FAILURE_LIMITER, c.req.header("cf-connecting-ip") || "unknown");
}

// Shared account: cap expensive actions across clients at each edge location.
// This is an abuse/cost guardrail, not an authorization or exact global quota.
export const limitApiOperations = createMiddleware<Env>(async (c, next) => {
  const path = c.req.path;
  const write = !["GET", "HEAD", "OPTIONS"].includes(c.req.method) && path !== "/api/logout";
  const heavy = (write && path.startsWith("/api/import/")) || (c.req.method === "GET" && path.startsWith("/api/export/"));
  if (heavy) {
    const blocked = await check(c, c.env.HEAVY_LIMITER, "inventory");
    if (blocked) return blocked;
  }
  if (write) {
    const blocked = await check(c, c.env.WRITE_LIMITER, "inventory");
    if (blocked) return blocked;
  }
  await next();
});
