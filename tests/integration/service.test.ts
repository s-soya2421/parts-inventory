import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import service from "../../src/worker/service";
import { authHeader, createTestClient } from "./harness";

const init = readFileSync("scripts/init-workspace.sql", "utf8");

function workspace(name: string) {
  const db = createTestClient().db;
  const host = name + ".example.com";
  const env = {
    DB: db as unknown as D1Database,
    WORKSPACE_HOST: host,
    BASIC_AUTH_USER: name,
    BASIC_AUTH_PASSWORD: name + "-pass",
  };
  const authorization = authHeader(name, env.BASIC_AUTH_PASSWORD);
  const send = (url: string, options: RequestInit = {}) =>
    service.fetch(new Request(url, { ...options, headers: { authorization, ...options.headers } }), env);
  const url = "https://" + host + "/api/categories";
  return { db, env, send, url, authorization, initialize: () => db.exec(init.replace("pilot.example.com", host)) };
}

it("rejects missing or incorrect DB ownership and refuses reassignment", async () => {
  const a = workspace("alpha");
  expect((await a.send(a.url)).status).toBe(503);
  await a.initialize();
  await expect(a.db.exec(init)).rejects.toThrow();
  const b = workspace("beta");
  b.env.DB = a.env.DB;
  expect((await b.send(b.url)).status).toBe(503);
  expect((await a.send(a.url)).status).toBe(200);
});

it("checks the URL and credentials before access, including SPA requests", async () => {
  const a = workspace("alpha");
  const b = workspace("beta");
  expect((await a.send(b.url, { headers: { "x-forwarded-host": a.env.WORKSPACE_HOST } })).status).toBe(404);
  expect((await a.send(a.url.replace("https:", "http:"))).status).toBe(404);
  expect((await a.send("https://alpha.example.com/", { headers: { authorization: b.authorization } })).status).toBe(
    401,
  );
});

it("isolates concurrent writes and ignores client-supplied workspace selectors", async () => {
  const a = workspace("alpha");
  const b = workspace("beta");
  await Promise.all([a.initialize(), b.initialize()]);
  const results = await Promise.all(
    [a, b].map((w) =>
      w.send(w.url + "?workspace=beta", {
        method: "POST",
        headers: { "content-type": "application/json", "x-workspace": "beta" },
        body: JSON.stringify({ name: w.env.BASIC_AUTH_USER + "-private" }),
      }),
    ),
  );
  expect(results.map((r) => r.status)).toEqual([201, 201]);
  for (const [own, other] of [
    [a, b],
    [b, a],
  ]) {
    const response = await own.send(own.url);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const body = await response.text();
    expect(body).toContain(own.env.BASIC_AUTH_USER + "-private");
    expect(body).not.toContain(other.env.BASIC_AUTH_USER + "-private");
  }
});
