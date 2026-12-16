# Operations

## Prerequisites

- Node.js
- pnpm
- Cloudflare account
- Wrangler login for remote deploy

## Local Setup

```bash
cd electronics-inventory
pnpm install
cp .dev.vars.example .dev.vars
```

`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` は画面とAPI全体を保護するBasic認証用。Vite proxyは認証情報を自動付与しないため、Vite経由では先に `http://localhost:5173/api/health` を開き、ブラウザのBasic認証でログインする。未設定または空の場合は `BASIC_AUTH_NOT_CONFIGURED` を返す。Cloudflare宛のsecret値は空にしないでください。

## D1 Creation

Cloudflare上にD1を作成する。

```bash
pnpm wrangler d1 create electronics_inventory
```

出力された `database_id` を `wrangler.toml` の `database_id` に設定する。

## Migration

ローカルD1:

```bash
pnpm db:migrate:local
```

Cloudflare上のD1:

```bash
pnpm db:migrate:remote
```

## Local Development

ターミナルを2つ使う。

```bash
pnpm dev:worker
```

```bash
pnpm dev:web
```

- Web: `http://localhost:5173`
- Worker API: `http://localhost:8787`

Vite dev server は `/api` を Worker にプロキシする。

## Build

```bash
pnpm build
```

このコマンドはTypeScriptの型チェックとVite buildを実行する。

## Test

```bash
pnpm test:web
pnpm test:api
pnpm test
```

`test:web` はフロントのロジックと worker service の軽量ユニットテストを実行する。`test:api` は `API_BASE_URL` が未設定の場合 skip される。API統合テストを実行する場合は Worker を起動し、Basic認証の値とURLを指定する。

```bash
API_BASE_URL=http://127.0.0.1:8787 BASIC_AUTH_USER=inventory BASIC_AUTH_PASSWORD=inventory-pass pnpm test:api
```

現状の自動テストは API CRUD/export/属性検索、import parser、URL filter、API client cache、PartsService の主要分岐を中心に確認する。locations/statuses/import revert/bulk update/analytics は追加テスト対象。

## Deploy

```bash
pnpm wrangler login
pnpm build
pnpm db:migrate:remote
pnpm wrangler secret put BASIC_AUTH_USER
pnpm wrangler secret put BASIC_AUTH_PASSWORD
pnpm wrangler deploy
```

`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` はsecretとして登録し、リポジトリには保存しない。

不具合報告はD1にのみ保存し、GitHubへの送信・自動通知は行わない。管理者はD1の bug_reports テーブルを確認する。報告内容に秘密情報を含めない。旧GitHub連携用secretは、移行後に管理者が対象Workerを確認して削除し、専用トークンを失効させる。

CIなどで環境変数が注入されていることを事前確認する場合は、以下を実行する。

```bash
pnpm verify:cloudflare-secrets
```

## Smoke Test

Worker起動後に疎通を確認する。

```bash
curl -u inventory:inventory-pass http://localhost:8787/api/health
```

Basic認証なしでは `401` になり、正しいBasic認証付きで `GET` が成功することを確認する。

## Operational Notes

- 画面と閲覧APIはBasic認証で保護する。本格ログインは未実装。
- `GET /api/export/parts?format=json&mode=raw` は部品データのエクスポートであり、D1の完全なバックアップではない。完全復旧は `docs/disaster-recovery.md` を参照する。
- PDFの日本語フォント埋め込みは未対応。日本語を含む外部提出用帳票では出力確認を行う。

## Logout and Security Checks

- `assets.run_worker_first = true` を維持する。静的ファイル・SPAの画面遷移もWorkerの認証処理を通すために必須。
- ヘッダーとスマホメニューのログアウトは、認証画面で「キャンセル」を選ぶ案内を表示してから `POST /api/logout` をフォーム送信する。通常ログインと同じrealmの `401 WWW-Authenticate` を返し、認証キャッシュの無効化を促す。正しいID・パスワードを再入力しても401になるため、再入力せずキャンセルする。401のHTMLが読み込まれた後、meta refreshで固定の `/` へ戻る。トップでも認証が必要なので再度ダイアログが出ることがある。
- Chromeが認証キャンセル後に再送した `POST /api/logout` に認証情報がなくても、認証middlewareが同じ401の案内HTMLを返す。`/api/logout` に `Authentication required.` だけが表示される旧動作を防ぐ。通常の画面・APIは引き続き認証が必要で、GETの直接アクセスではログアウトしない。
- Basic認証キャッシュをJavaScriptから直接削除するAPIはない。401後のキャッシュ無効化・認証画面のキャンセル・HTMLの読み込みはブラウザに依存する。Linux上のPlaywright WebKitはSafari実機ではないため、公開後は対象Safariでも下記手順を確認する。旧方式の `Clear-Site-Data: "cookies"` と303だけではSafariでログアウトしないとの実機報告があり、この方式へ置き換えた。
- Cookie・localStorage/sessionStorage・保存済みテーマ・列順・インポート設定は保持する。`Clear-Site-Data` と `Set-Cookie` を送らず、DBへもアクセスしない。サーバーのID・パスワードとパスワードマネージャーの保存内容は変更しない。別タブに表示済みの画面を自動的に隠す機能は含まない。
- 認証済みレスポンス、エクスポート、認証エラーは `Cache-Control: no-store`。HTMLにはCSP・クリックジャッキング対策・`nosniff` を付与する。外部画像はHTTPSのみ許可する。
- 更新APIでは別originの `Origin`、`Sec-Fetch-Site: cross-site/same-site` を拒否する。ボディ付きAPIはJSONを要求し、1,000,000 bytesまでに制限する（logoutの同originフォームは例外）。ヘッダーなしの認証済みCLIリクエストは利用可能。
- 本番ホストで未認証の `/`、`/parts`、`/assets/...`、`/api/health` がすべて401になることを確認する。本番に対する確認は読取リクエストだけにする。
- `pnpm audit` は開発依存も含める。`pnpm audit --prod` も確認する。残る開発依存の問題は `docs/security-review-20261010.md` に記録する。
- SheetJSは公式CDNの固定バージョンを使用する。`pnpm-lock.yaml` のintegrityを維持し、`pnpm install --frozen-lockfile` で再現する。脆弱なnpm版 `xlsx 0.18.5` に戻さない。

### Chrome・Safariでのログアウト確認

1. ログインし、在庫一覧を再読み込みして表示できることを確認する。
2. ログアウトボタンを押し、最初の案内では「OK」を選ぶ。
3. 続くブラウザの認証画面ではID・パスワードを入力せず「キャンセル」を選ぶ。トップでも認証画面が出たら同じくキャンセルする。
4. トップの再読み込みと `/api/health` へのアクセスで認証が必要になることを確認する。認証なしで一覧やAPI結果が出る場合は、キャッシュが残っているため成功扱いにしない。
5. 再ログイン後、在庫データと保存済み設定が保持されていることを確認する。

HTTP 401はこのログアウト処理の意図した応答。HTTP 401が返ったことだけではキャッシュ消去成功とは判断しない。確認するのは、その後の通信で以前の認証情報が自動送信されないこと。OSとChrome・Safariのバージョンも記録する。Windows Chromeでは、キャンセル後に認証情報なしのログアウトPOSTがあっても `/` へ戻ることを確認する。

## v0.2.1 Upgrade Safety (proposed; do not auto-deploy)

PR #7 adds two additive migrations: `0011_atomic_create_tokens.sql` and `0012_import_after_snapshots.sql`. Before any approved deployment, verify a D1 Time Travel recovery bookmark, apply migrations **before** the new Worker, and inspect recent import/stock/CSV/API flows. Do not run remote migrations or restores automatically. Import batches predating post-import snapshots reject automatic revert with HTTP 409 rather than overwrite later edits.

## PR②: Backup / Restore and Additional Migration Safety

- Detailed recovery runbook: `docs/disaster-recovery.md`.
- The disposable D1 round-trip job verifies a **local** SQL backup and restore only. It is **not** a successful remote Cloudflare restore test, and it does not guarantee zero downtime.
- In addition to the v0.2.1 migrations listed above, this PR adds `0013_atomic_import_revert_guard.sql`. Review the applicable migration order and validate against a staging D1 before any approved production deployment.
- Create and verify a Cloudflare D1 Time Travel recovery point before migration. Run remote migrations **before** deploying the matching Worker code, within a separately approved release procedure.
- **Do not** export or restore the live D1 as part of normal deployment. Remote export can block database requests, and Time Travel restore can cancel in-flight queries.

## Additional Entry Hardening

- Basic認証と既存ログアウト挙動は変更しない。パスワードは十分に長いランダムな値を使用し、パスワードマネージャーで保存する。既存の認証情報のローテーションは管理者と利用者が調整する。
- 本番WorkerのRate Limiting bindingは入口300件/分とBasic認証失敗15件/分（いずれもCloudflare接続元IPごと、別namespace）、認証済み更新90件/分、インポート・エクスポート12件/分（後者2つは各エッジ拠点内で共通）。通常の操作を優先した初期値であり、実測で調整する。超過時は429、60秒後の再試行を案内する。認証情報のない初回チャレンジ・認証成功・正常なログアウトは認証失敗枠を消費しない。誤った認証情報を提出した場合は失敗枠を消費し、超過すると429になる。正しい認証情報は失敗枠の超過だけでは拒否しないが、入口の上限は迂回しない。失敗枠は認証結果を判定した後に適用するため、資格情報の照合回数そのものを15回に制限する仕組みではない。分散攻撃に対する厳密な全体上限ではない。認証試行そのものを遮断するには別途Access等で入口を保護する。
- 初回デプロイ前にnamespace_idがCloudflareアカウント内の他用途と重複しないことを確認する。RATE_LIMIT_REQUIRED=trueの場合、対象bindingが存在しない、または呼び出しに失敗すると503で拒否する。既存の生成型Preview設定にはbindingを追加していないため、プレビューではこの防御を有効化済みと見なさない。プレビューを含む入口のAccess制限を別途確認する。
- 管理者はCloudflare AccessのWorker単位保護を検討する（https://developers.cloudflare.com/workers/configuration/cloudflare-access/）。許可する利用者を限定し、利用者とログイン継続期間を調整する。Access適用前に予備の管理経路を確認し、すべての関連ホスト・プレビューが意図どおり保護されることを承認済みの検証環境で確認する。Basic認証を先に削除しない。Accessが未導入の場合は、利用可能なWAF/エッジレート制限で認証試行を抑える。
- GitHub自動発行停止後、旧GITHUB_TOKEN、GITHUB_REPOSITORY、GITHUB_ISSUE_ASSIGNEEを対象Workerから削除し、他サービスと共用していない旧トークンを失効させる。既存IssueやD1レコードは削除しない。
- レート制限の公式仕様: https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/ 。ローカルの回帰テストはモックbindingを使う。本番の制限値・適用状況・Access・トークン削除は別途管理者が確認する。
