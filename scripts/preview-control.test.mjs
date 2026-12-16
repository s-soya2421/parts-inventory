import test from "node:test";
import assert from "node:assert/strict";
import { authorize, verifyPinnedRequest, requireIndependentApproval, OWNER, OWNER_ID, UPSTREAM, FORK } from "./preview-control.mjs";
import { buildConfigs, exactResource, resourceNames, validateArtifact, previewCredentials } from "./preview-deploy.mjs";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const sha = "a".repeat(40);
const event = { issue: { number: 39, pull_request: {} }, comment: { user: { login: OWNER, id: OWNER_ID }, body: "/preview deploy " + sha } };
const pr = { number: 39, state: "open", draft: false, user: { id: OWNER_ID }, base: { ref: "main", repo: { full_name: UPSTREAM } }, head: { sha, repo: { full_name: FORK, id: 1265827272, owner: { id: OWNER_ID } } } };
const context = { actor: OWNER, actorId: OWNER_ID, triggeringActor: OWNER, attempt: 1, repository: UPSTREAM };
test("only exact authorized account and current commit deploy", () => {
  assert.deepEqual(authorize(event, pr, context), { mode: "deploy", number: "39", sha });
  for (const patch of [{actor:"outsider"},{actorId:1},{triggeringActor:"outsider"},{attempt:2},{repository:FORK}]) assert.throws(() => authorize(event,pr,{...context,...patch}));
  for (const patch of [{state:"closed"},{draft:true},{user:{id:1}},{head:{...pr.head,sha:"b".repeat(40)}},{head:{...pr.head,repo:{...pr.head.repo,id:1}}},{base:{...pr.base,ref:"other"}}]) assert.throws(() => authorize(event,{...pr,...patch},context));
  for (const body of ["/preview deploy latest", "/preview deploy " + sha.slice(0,7), "/preview deploy " + sha + "; echo x", "/preview deploy " + "b".repeat(40)]) assert.throws(() => authorize({...event,comment:{...event.comment,body}},pr,context));
  assert.throws(() => authorize({...event,comment:{...event.comment,user:{login:OWNER,id:1}}},pr,context));
});
test("authorized cleanup works after close", () => {
  assert.equal(authorize({...event,comment:{...event.comment,body:"/preview cleanup"}},{...pr,state:"closed"},context).mode,"cleanup");
});
test("isolated resources and no-bundle deployment", () => {
  const cfg = buildConfigs(39,"11111111-1111-1111-1111-111111111111");
  assert.equal(cfg.preview.no_bundle,true);
  assert.equal(cfg.preview.d1_databases,undefined);
  assert.equal(cfg.preview.previews.d1_databases[0].database_name,"parts-inventory-preview-pr-39");
  assert.notEqual(resourceNames(39).database,resourceNames(40).database);
  assert.throws(() => resourceNames("../39"));
  assert.throws(() => exactResource([{name:"pr-39"},{name:"pr-39"}],"pr-39"));
});
test("artifact rejects config, symlink and non-SQL migrations", () => {
  const root = mkdtempSync(join(tmpdir(),"preview-test-"));
  try {
    mkdirSync(join(root,"assets")); mkdirSync(join(root,"migrations"));
    writeFileSync(join(root,"index.js"),"export default {}");
    writeFileSync(join(root,"migrations","0001_initial.sql"),"SELECT 1;");
    validateArtifact(root);
    writeFileSync(join(root,"wrangler.toml"),""); assert.throws(() => validateArtifact(root));
    rmSync(join(root,"wrangler.toml")); symlinkSync(join(root,"index.js"),join(root,"assets","link")); assert.throws(() => validateArtifact(root));
    rmSync(join(root,"assets","link")); writeFileSync(join(root,"migrations","bad.js"),""); assert.throws(() => validateArtifact(root));
  } finally { rmSync(root,{recursive:true,force:true}); }
});

test("PR credentials are deterministic, isolated, and reject a short seed", () => {
  const seed = "a".repeat(32);
  const a = previewCredentials(39,"preview",seed);
  assert.equal(a.password.length,64);
  assert.deepEqual(a,previewCredentials(39,"preview",seed));
  assert.notEqual(a.password,previewCredentials(40,"preview",seed).password);
  assert.notEqual(a.password,previewCredentials(39,"preview","b".repeat(32)).password);
  assert.throws(() => previewCredentials(39,"preview","short"));
  assert.throws(() => previewCredentials(39,"bad:user",seed));
});
test("only recorded repository owner approval for preview is accepted", () => {
  const ownerId = 123;
  const review = {state:"approved",user:{id:ownerId},environments:[{name:"preview"}]};
  requireIndependentApproval([review],ownerId);
  for (const rows of [[], [{...review,state:"rejected"}],[{...review,user:{id:OWNER_ID}}],[{...review,environments:[{name:"production"}]}]]) assert.throws(() => requireIndependentApproval(rows,ownerId));
  assert.throws(() => requireIndependentApproval([review],OWNER_ID));
});

test("omitted SHA pins the head at authorization and refuses a later push", () => {
  const automatic = {...event, comment:{...event.comment, body:"/preview deploy"}};
  const pinned = authorize(automatic, pr, context);
  assert.deepEqual(pinned, {mode:"deploy",number:"39",sha});
  verifyPinnedRequest(pinned,"deploy",sha);
  const newer = authorize(automatic,{...pr,head:{...pr.head,sha:"b".repeat(40)}},context);
  assert.throws(() => verifyPinnedRequest(newer,"deploy",pinned.sha));
  for (const invalid of [undefined,"",sha.slice(0,7)]) assert.throws(() => verifyPinnedRequest(pinned,"deploy",invalid));
  assert.throws(() => verifyPinnedRequest(pinned,"cleanup",""));
  assert.throws(() => authorize(automatic,{...pr,draft:true},context));
  assert.throws(() => authorize(automatic,pr,{...context,actor:"outsider"}));
  for (const invalid of [undefined,null,"x".repeat(40)]) assert.throws(() => authorize(automatic,{...pr,head:{...pr.head,sha:invalid}},context));
});

test("unauthorized users cannot request cleanup or deploy without SHA", () => {
  for (const body of ["/preview cleanup", "/preview deploy"]) {
    const request = {...event,comment:{...event.comment,body}};
    for (const patch of [{actor:"outsider"},{actorId:1},{triggeringActor:"outsider"},{attempt:2}]) {
      assert.throws(() => authorize(request,pr,{...context,...patch}));
    }
    assert.throws(() => authorize({...request,comment:{...request.comment,user:{login:OWNER,id:1}}},pr,context));
  }
});
