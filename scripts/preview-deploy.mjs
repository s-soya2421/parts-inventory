import { spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { appendFileSync, mkdtempSync, writeFileSync, rmSync, lstatSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const WORKER = "parts-inventory";

// The seed never leaves the trusted runner; each preview sees only its own password.
export function previewCredentials(pr, user, seed) {
  resourceNames(pr);
  if (!user || user.includes(":") || seed.length < 32) throw new Error("Preview username must be nonempty without colon; seed needs 32+ random characters");
  return { user, password: createHmac("sha256", seed).update("parts-inventory/preview/v1/pr-" + pr).digest("hex") };
}

export function validateArtifact(root) {
  const entries = readdirSync(root).sort();
  if (entries.join(",") !== "assets,index.js,migrations") throw new Error("Unexpected artifact layout");
  let bytes = 0; let files = 0;
  function visit(path) {
    const info = lstatSync(path);
    if (info.isSymbolicLink()) throw new Error("Symlink in artifact");
    if (info.isDirectory()) { for (const name of readdirSync(path)) { if (name.startsWith(".")) throw new Error("Hidden artifact entry"); visit(join(path, name)); } return; }
    if (!info.isFile()) throw new Error("Unexpected artifact file");
    bytes += info.size; files++;
    if (bytes > 100 * 1024 * 1024 || files > 10000) throw new Error("Artifact limit exceeded");
  }
  visit(root);
  if (!lstatSync(join(root,"index.js")).isFile() || !lstatSync(join(root,"assets")).isDirectory() || !lstatSync(join(root,"migrations")).isDirectory()) throw new Error("Invalid artifact types");
  const migrations = readdirSync(join(root,"migrations"));
  if (!migrations.length || migrations.some(name => !/^[0-9]{4}_[a-z0-9_]+\.sql$/.test(name) || !lstatSync(join(root,"migrations",name)).isFile())) throw new Error("Invalid migration files");
}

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
      name: WORKER, main: resolve(root, "index.js"), no_bundle: true, compatibility_date: "2026-06-03",
      compatibility_flags: ["nodejs_compat"],
      assets: { directory: resolve(root, "assets"), binding: "ASSETS", run_worker_first: true },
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

async function cfEnvelope(path, method = "GET", body) {
  const account = required("CLOUDFLARE_ACCOUNT_ID");
  if (!/^[0-9a-f]{32}$/i.test(account)) throw new Error("Invalid account ID");
  const response = await fetch("https://api.cloudflare.com/client/v4/accounts/" + account + path, {
    method, headers: { Authorization: "Bearer " + required("CLOUDFLARE_API_TOKEN"), "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30000),
  });
  const json = await response.json();
  if (!response.ok || !json.success) throw new Error("Cloudflare " + method + " failed (" + response.status + "): " + JSON.stringify(json.errors ?? []));
  return json;
}

async function cf(path, method = "GET", body) {
  return (await cfEnvelope(path, method, body)).result;
}

async function namedResource(path, name) {
  const records = [];
  for (let page = 1; page <= 100; page++) {
    const result = await cfEnvelope(path + "?name=" + encodeURIComponent(name) + "&per_page=100&page=" + page);
    if (!Array.isArray(result.result)) throw new Error("Invalid paginated list response");
    records.push(...result.result);
    if (result.result_info?.total_pages != null ? page >= result.result_info.total_pages : result.result.length < 100) {
      return exactResource(records, name);
    }
  }
  throw new Error("Resource listing pagination limit exceeded");
}

function databaseByName(name) {
  return namedResource("/d1/database", name);
}

function previewByName(name) {
  return namedResource("/workers/workers/" + WORKER + "/previews", name);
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
  const artifact = resolve(required("PREVIEW_ARTIFACT"));
  validateArtifact(artifact);
  const names = resourceNames(pr);
  const { user, password } = previewCredentials(pr, required("PREVIEW_BASIC_AUTH_USER"), required("PREVIEW_BASIC_AUTH_PASSWORD"));
  if (process.env.GITHUB_ACTIONS === "true") console.log("::add-mask::" + password);
  // Never copy production data or load the production wrangler.toml.
  let db;
  let createdDb = false;
  let existingPreview;
  let attemptedPreview = false;
  let dir, configDir;
  try {
    // Resolve both identities before mutation; never roll back pre-existing resources.
    existingPreview = await previewByName(names.preview);
    db = await databaseByName(names.database);
    if (!db) {
      db = await cf("/d1/database", "POST", { name: names.database });
      createdDb = true;
    }
    if (db.name !== names.database || !UUID.test(db.uuid ?? "")) throw new Error("Unexpected D1 identity");
    const configs = buildConfigs(pr, db.uuid, artifact);
    dir = mkdtempSync(join(tmpdir(), "parts-preview-"));
    configDir = mkdtempSync(resolve(process.cwd(), ".preview-config-"));
    const migrationFile = join(configDir, "migration.json");
    const previewFile = join(configDir, "preview.json");
    const secretsFile = join(dir, "secrets.json");
    writeFileSync(migrationFile, JSON.stringify(configs.migration));
    writeFileSync(previewFile, JSON.stringify(configs.preview));
    writeFileSync(secretsFile, JSON.stringify({ BASIC_AUTH_USER: user, BASIC_AUTH_PASSWORD: password }), { mode: 0o600 });
    // The upstream lockfile already contains Wrangler >= 4.135.0.
    const cli = ["exec", "wrangler"];
    run([...cli, "d1", "migrations", "apply", names.database, "--remote", "--config", migrationFile]);
    attemptedPreview = true;
    run([...cli, "preview", "--config", previewFile, "--name", names.preview, "--ignore-base-config"]);
    run([...cli, "preview", "secret", "bulk", secretsFile, "--config", previewFile, "--name", names.preview]);
    // Query the authenticated API rather than parsing the CLI's human/machine output.
    const deployed = await previewByName(names.preview);
    const matchedUrl = deployed?.urls?.find((value) => {
      const target = new URL(value);
      return target.protocol === "https:" && target.hostname.startsWith(names.preview + "-" + WORKER + ".") && target.hostname.endsWith(".workers.dev") && !target.username && !target.password && !target.search && !target.hash && target.pathname === "/";
    });
    if (!matchedUrl) throw new Error("No expected workers.dev Preview URL");
    const url = new URL(matchedUrl).origin;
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
  } catch (error) {
    try {
      // A CLI failure may still have created a Preview. Do not remove an existing one.
      if (!existingPreview && attemptedPreview) {
        const created = await previewByName(names.preview);
        if (created) {
          if (!/^[0-9a-f]{32}$/i.test(created.id)) throw new Error("Unexpected Preview ID during rollback", { cause: error });
          await cf("/workers/workers/" + WORKER + "/previews/" + created.id, "DELETE");
        }
      }
      // If an existing Preview might now reference the new DB, leave it for inspection.
      if (createdDb && (!existingPreview || !attemptedPreview)) {
        const current = await databaseByName(names.database);
        if (current && db?.name === names.database && UUID.test(db.uuid) && current.uuid === db.uuid) {
          await cf("/d1/database/" + db.uuid, "DELETE");
        } else if (current) throw new Error("D1 identity changed during rollback", { cause: error });
      }
    } catch {
      console.error("Rollback incomplete; inspect PR resources and run authorized cleanup.");
    }
    throw error;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
    if (configDir) rmSync(configDir, { recursive: true, force: true });
  }
}

async function cleanup(pr) {
  const names = resourceNames(pr);
  const path = "/workers/workers/" + WORKER + "/previews";
  const preview = await previewByName(names.preview);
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
