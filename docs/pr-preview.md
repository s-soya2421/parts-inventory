# PR Preview (Cloudflare Workers + D1)

This workflow creates a native Worker Preview `pr-N` and an isolated D1 `parts-inventory-preview-pr-N`, uses migration-provided sample data only, runs an authenticated HTTP smoke test, posts a stable URL to the PR, and removes both on close. No production migration or deployment command is called. Existing PR data is reused on pushes; if a migration becomes incompatible, close/reopen or explicitly remove that PR's resources (test data will be lost).

## One-time setup

1. In Cloudflare, create a narrowly scoped API token for the account that owns `parts-inventory` with Workers Scripts Write (or Workers Editor) and D1 Write. If Wrangler requires account metadata access, add only the needed Account Settings Read. No global API key.
2. In GitHub repository Settings → Environments, create `preview`. Add environment secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PREVIEW_BASIC_AUTH_USER`, `PREVIEW_BASIC_AUTH_PASSWORD` (16+ characters, different from production). A username cannot contain a colon. Configure required reviewers if supported and appropriate. Only trusted same-repository branches run this workflow; fork PRs are skipped. Do not approve untrusted code because deployment code can access the token.
3. Settings → Secrets and variables → Actions → Variables: set repository variable `ENABLE_PR_PREVIEWS` to `true`. Enable this only once secrets are ready. Push to the PR or reopen it to trigger. If using Cloudflare Workers Builds already, avoid duplicate preview deployment by disabling its non-production branch builds. Ensure workers.dev Preview URLs are enabled on the Worker.
4. Check the PR comment and Actions job. The Preview URL is public-facing but requires separate Basic auth; Cloudflare Access is an additional optional protection. Never add production data or production credentials to this environment.

## Implementation details and limitations

- Quality gate: install, lint, web and D1 integration tests, build, production dependency audit. Separate deploy job exposes Cloudflare credentials only to the deployment step. No pull_request_target workflow executes PR code. GitHub serializes deploy/cleanup per PR.
- Native Preview requires Wrangler >=4.135.0. The project lockfile is unchanged; Preview commands use the explicitly pinned 4.135.0 CLI via pnpm dlx, while D1 migrations use the lockfile-managed CLI. For supply-chain hardening, migrate the CLI into the project lockfile in a follow-up. Generated configs are independent of production bindings. The deployment initially fails closed until Preview secrets are added; URL is posted only after auth and HTTP smoke tests pass.
- Real Cloudflare deployment and browser E2E are not verified by offline tests. The HTTP smoke verifies unauthenticated rejection, health, D1 list and HTML. Existing UI tests exercise browser-like behavior in jsdom, not a deployed browser.
- Cleanup uses exact names and Cloudflare IDs. It deletes Preview before D1 and fails closed on API errors. If disabled or credentials revoked before close, manually delete only the specific Preview and PR database in Cloudflare. If D1 migration fails, leave the test DB to diagnose; close/reopen to recreate. Keep production DB unchanged.
- Free-plan D1 database limits apply; monitor count and clean up old PRs. No secrets in PR comments or generated files committed to Git.
