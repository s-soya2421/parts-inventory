import test from "node:test";
import assert from "node:assert/strict";
import { buildConfigs, exactResource, resourceNames } from "./pr-preview.mjs";
const id = "11111111-1111-1111-1111-111111111111";
test("PR resource names are distinct and reject arbitrary names", () => {
  assert.notEqual(resourceNames(11).database, resourceNames(12).database);
  for (const bad of ["main", "0", "-1", "1;rm", "../11"]) assert.throws(() => resourceNames(bad));
});
test("generated config binds only the PR D1, never production", () => {
  const { preview, migration } = buildConfigs(11, id);
  assert.equal(preview.name, "parts-inventory");
  assert.equal(preview.d1_databases, undefined);
  assert.equal(preview.previews.d1_databases[0].database_name, "parts-inventory-preview-pr-11");
  assert.deepEqual(preview.previews.d1_databases, migration.d1_databases);
  assert.equal(migration.d1_databases[0].database_id, id);
  assert.throws(() => buildConfigs(11, "db-parts"));
});
test("cleanup selects exact names only and rejects ambiguous matches", () => {
  const rows = [{name:"pr-110"}, {name:"pr-11"}, {name:"main"}];
  assert.equal(exactResource(rows, "pr-11"), rows[1]);
  assert.equal(exactResource(rows, "pr-1"), null);
  assert.throws(() => exactResource([rows[1], rows[1]], "pr-11"));
});
