import { Hono } from "hono";
import { app } from "./app";
import { requireBasicAuth } from "./middleware/basic-auth";
import type { Env } from "./types";

type ServiceEnv = {
  Bindings: Env["Bindings"] & { WORKSPACE_HOST?: string };
};

const service = new Hono<ServiceEnv>();

service.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol !== "https:" || url.host !== c.env.WORKSPACE_HOST) {
    return c.body(null, 404);
  }
  await next();
  c.header("Cache-Control", "private, no-store");
});

// Authenticate before spending a D1 read. The original app remains independently protected.
service.use("*", requireBasicAuth);
service.use("*", async (c, next) => {
  try {
    const workspace = await c.env.DB.prepare("SELECT host FROM service_workspace WHERE id = 1").first<{
      host: string;
    }>();
    if (workspace?.host !== c.env.WORKSPACE_HOST) return c.body(null, 503);
  } catch {
    // Includes uninitialized databases and accidental bindings to the legacy DB.
    return c.body(null, 503);
  }
  await next();
});

service.all("*", (c) => app.fetch(c.req.raw, c.env));
export default service;
