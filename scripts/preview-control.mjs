import { readFileSync, appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

export const OWNER = "s-soya2421";
export const OWNER_ID = 214680719;
export const UPSTREAM = "nyokkirokki/parts-inventory";
export const FORK = "s-soya2421/parts-inventory";
const SHA = /^[0-9a-f]{40}$/;
const PR = /^[1-9][0-9]{0,8}$/;

export function authorize(event, pull, context) {
  const { actor, actorId, triggeringActor, attempt, repository } = context;
  if (repository !== UPSTREAM || actor !== OWNER || Number(actorId) !== OWNER_ID ||
      triggeringActor !== OWNER || String(attempt) !== "1" ||
      event.comment?.user?.login !== OWNER || event.comment?.user?.id !== OWNER_ID ||
      !event.issue?.pull_request) throw new Error("Unauthorized preview request");
  const number = String(event.issue.number);
  if (!PR.test(number) || pull.number !== Number(number) || pull.base?.repo?.full_name !== UPSTREAM ||
      pull.base?.ref !== "main" || pull.user?.id !== OWNER_ID ||
      pull.head?.repo?.full_name !== FORK || pull.head?.repo?.owner?.id !== OWNER_ID ||
      pull.head?.repo?.id !== 1265827272) throw new Error("Unexpected pull request identity");
  const body = event.comment.body.trim();
  if (body === "/preview cleanup") return { mode: "cleanup", number, sha: "" };
  const match = /^\/preview deploy(?: ([0-9a-f]{40}))?$/.exec(body);
  const sha = pull.head?.sha;
  if (!match || pull.state !== "open" || pull.draft || typeof sha !== "string" || !SHA.test(sha) ||
      (match[1] !== undefined && match[1] !== sha))
    throw new Error("Use /preview deploy, optionally followed by the exact current 40-character SHA of an open non-draft PR");
  return { mode: "deploy", number, sha };
}

export function verifyPinnedRequest(result, expectedMode, expectedSha) {
  if (expectedMode && result.mode !== expectedMode) throw new Error("Mode changed");
  if (expectedMode === "deploy" && (typeof expectedSha !== "string" || !SHA.test(expectedSha) || result.sha !== expectedSha))
    throw new Error("PR changed after authorization or pinned SHA missing");
  if (expectedSha && result.sha !== expectedSha) throw new Error("PR changed after authorization");
}

export function requireIndependentApproval(reviews, ownerId) {
  if (!Array.isArray(reviews) || !Number.isSafeInteger(ownerId) || ownerId <= 0 || ownerId === OWNER_ID) throw new Error("Invalid approval context");
  if (!reviews.some(review => review.state === "approved" && review.user?.id === ownerId &&
      review.environments?.some(environment => environment.name === "preview"))) {
    throw new Error("Independent repository owner approval for preview is required");
  }
}

async function verifyApproval(event) {
  const run = process.env.GITHUB_RUN_ID;
  if (!/^[1-9][0-9]*$/.test(run ?? "")) throw new Error("Invalid run ID");
  const response = await fetch("https://api.github.com/repos/" + UPSTREAM + "/actions/runs/" + run + "/approvals", {
    headers: { Authorization: "Bearer " + process.env.GH_TOKEN, Accept: "application/vnd.github+json" },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("Approval lookup failed: " + response.status);
  requireIndependentApproval(await response.json(), event.repository?.owner?.id);
}

async function main() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const number = String(event.issue?.number);
  if (!PR.test(number)) throw new Error("Invalid PR");
  const response = await fetch("https://api.github.com/repos/" + UPSTREAM + "/pulls/" + number, {
    headers: { Authorization: "Bearer " + process.env.GH_TOKEN, Accept: "application/vnd.github+json" },
    redirect: "error", signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error("PR lookup failed: " + response.status);
  const result = authorize(event, await response.json(), {
    actor: process.env.GITHUB_ACTOR, actorId: process.env.GITHUB_ACTOR_ID,
    triggeringActor: process.env.TRIGGERING_ACTOR, attempt: process.env.GITHUB_RUN_ATTEMPT,
    repository: process.env.GITHUB_REPOSITORY,
  });
  verifyPinnedRequest(result, process.env.EXPECTED_MODE, process.env.EXPECTED_SHA);
  if (process.env.REQUIRE_PREVIEW_APPROVAL === "true") await verifyApproval(event);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, Object.entries(result).map(([k,v]) => k + "=" + v + "\n").join(""));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    "### Authorized preview request\n\nPR: #" + result.number + "\n\nMode: " + result.mode +
    (result.sha ? "\n\nPinned commit: [" + result.sha + "](https://github.com/" + FORK + "/commit/" + result.sha + ")" : "") + "\n");
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
