import { spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WORKER = "parts-inventory";
const PREVIEW_WRANGLER = "4.135.0";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resourceNames(pr) {
  if (!/^[1-9][0-9]{0,8}$/.test(String(pr))) throw new Error("Invalid PR number");
  return { preview: "pr-" + pr, database: "parts-inventory-preview-pr-" + pr };
}

export function buildConfigs(pr, databaseId, root = process.cwd()) {
  if (!UUID.test(databaseId)) throw new Error("Invalid preview D1 UUID");
  const names = resourceNames(pr);
  const d1 = { binding: "DB", database_name: names.database, database_id: databaseId, migrations_dir: resolve(root, "migrations") };
  return {
    migration: { name: names.database, compatibility_date: "2026-06-03", d1_databases: [d1] },
    preview: {
      name: WORKER, main: resolve(root, "src/worker/index.ts"), compatibility_date: "2026-06-03",
      compatibility_flags: ["nodejs_compat"],
      assets: { directory: resolve(root, "dist/client"), binding: "ASSETS", not_found_handling: "single-page-application", run_worker_first: true },
      previews: { d1_databases: [d1], observability: { enabled: true } },
    },
  };
}

export function exactResource(records, name) {
  if (!Array.isArray(records)) throw new Error("Invalid Cloudflare list response");
  const matches = records.filter((record) => record.name === name);
  if (matches.length > 1) throw new Error("Ambiguous resource: " + name);
  return matches[0] ?? null;
}

function required(key) {
  const value = process.env[key]?.trim();
  if (!value) throw new Error("Missing environment setting: " + key);
  return value;
}

async function cf(path, method = "GET", body) {
  const account = required("CLOUDFLARE_ACCOUNT_ID");
  if (!/^[0-9a-f]{32}$/i.test(account)) throw new Error("Invalid account ID");
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
    method, headers: { Authorization: "Bearer " + required("CLOUDFLARE_API_TOKEN"), "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error("Cloudflare " + method + " failed (" + response.status + "): " + JSON.stringify(json.errors ?? []));
  return json.result;
}

async function databaseByName(name) {
  return exactResource(await cf("/d1/database?name=" + encodeURIComponent(name) + "&per_page=100"), name);
}

function run(args, capture = false) {
  const result = spawnSync("pnpm", args, {
    encoding: "utf8", stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    timeout: 180000, maxBuffer: 8 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) throw new Error("Wrangler command failed: " + args.slice(0, 4).join(" "));
  return result.stdout;
}

async function deploy(pr) {
  const names = resourceNames(pr);
  const user = required("PREVIEW_BASIC_AUTH_USER");
  const password = required("PREVIEW_BASIC_AUTH_PASSWORD");
  if (user.includes(":") || password.length < 16) throw new Error("Preview username must not contain colon; password needs 16+ characters");
  // Never copy production data or load the production wrangler.toml.
  let db = await databaseByName(names.database);
  if (!db) db = await cf("/d1/database", "POST", { name: names.database });
  if (db.name !== names.database || !UUID.test(db.uuid ?? "")) throw new Error("Unexpected D1 identity");
  const configs = buildConfigs(pr, db.uuid);
  const dir = mkdtempSync(join(tmpdir(), "parts-preview-"));
  // Keep generated configs in repo root so bundling resolves the project's dependencies.
  const configDir = mkdtempSync(resolve(process.cwd(), ".preview-config-"));
  try {
    const migrationFile = join(configDir, "migration.json");
    const previewFile = join(configDir, "preview.json");
    const secretsFile = join(dir, "secrets.json");
    writeFileSync(migrationFile, JSON.stringify(configs.migration));
    writeFileSync(previewFile, JSON.stringify(configs.preview));
    writeFileSync(secretsFile, JSON.stringify({ BASIC_AUTH_USER: user, BASIC_AUTH_PASSWORD: password }), { mode: 0o600 });
    // Use lockfile-managed Wrangler for D1; pinned separate CLI for new native Preview feature.
    run(["exec", "wrangler", "d1", "migrations", "apply", names.database, "--remote", "--config", migrationFile]);
    const cli = ["dlx", "wrangler@" + PREVIEW_WRANGLER];
    const out = run([...cli, "preview", "--config", previewFile, "--name", names.preview, "--ignore-base-config", "--json"], true);
    const url = JSON.parse(out).preview?.urls?.[0];
    const target = new URL(url);
    if (target.protocol !== "https:" || !target.hostname.startsWith(names.preview + "-" + WORKER + ".") || !target.hostname.endsWith(".workers.dev")) throw new Error("Unexpected Preview URL");
    run([...cli, "preview", "secret", "bulk", secretsFile, "--config", previewFile, "--name", names.preview]);
    // Auth must fail closed, and the authenticated app must actually be able to read D1.
    const auth = "Basic " + Buffer.from(user + ":" + password).toString("base64");
    let ready = false;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        const anonymous = await fetch(url + "/api/health", { redirect: "error", signal: AbortSignal.timeout(10000) });
        const health = await fetch(url + "/api/health", { headers: { Authorization: auth }, redirect: "error", signal: AbortSignal.timeout(10000) });
        const parts = await fetch(url + "/api/parts?pageSize=1", { headers: { Authorization: auth }, redirect: "error", signal: AbortSignal.timeout(10000) });
        const page = await fetch(url + "/", { headers: { Authorization: auth }, redirect: "error", signal: AbortSignal.timeout(10000) });
        if (anonymous.status === 401 && health.ok && (await health.json()).ok === true && parts.ok && Array.isArray((await parts.json()).data) && page.ok && page.headers.get("content-type")?.includes("text/html")) { ready = true; break; }
      } catch { /* Allow propagation, but never publish an unverified URL. */ }
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (!ready) throw new Error("Preview authentication/API/UI smoke test failed");
    console.log("Preview ready: " + url);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, "preview_url=" + url + "\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(configDir, { recursive: true, force: true });
  }
}

async function cleanup(pr) {
  const names = resourceNames(pr);
  const path = "/workers/workers/" + WORKER + "/previews";
  const preview = exactResource(await cf(path + "?name=" + encodeURIComponent(names.preview) + "&per_page=100"), names.preview);
  if (preview) {
    if (!/^[0-9a-f]{32}$/i.test(preview.id)) throw new Error("Unexpected Preview ID");
    await cf(path + "/" + preview.id, "DELETE");
  }
  // Delete the database only after Preview deletion succeeds; never touch unmatched resources.
  const db = await databaseByName(names.database);
  if (db) {
    if (!UUID.test(db.uuid)) throw new Error("Unexpected D1 ID");
    await cf("/d1/database/" + db.uuid, "DELETE");
  }
  console.log("Cleaned up " + names.preview);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const mode = process.argv[2];
  const pr = required("PR_NUMBER");
  if (mode === "deploy") await deploy(pr);
  else if (mode === "cleanup") await cleanup(pr);
  else throw new Error("Expected deploy or cleanup");
}
