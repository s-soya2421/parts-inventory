# 招待制サービスの試験運用

1つの利用先に専用ホスト、Worker、D1、Basic認証の組を割り当てる。利用先内では全員に編集権限がある。個人アカウント、権限管理、課金、利用上限は未実装。一般登録は受け付けない。

## 新規の試験環境を用意する

1. Cloudflare で管理する専用ホストを決める。新しい Worker 名と新しい D1 名を用意する。既存の Worker 名、DB、認証情報を流用しない。
2. リポジトリ直下で次のファイルを作る。例の pilot は利用先ごとに置き換える。

```sh
cp wrangler.service.example.toml wrangler.service.toml
cp scripts/init-workspace.sql scripts/init-workspace.local.sql
pnpm wrangler d1 create parts-inventory-pilot
```

3. TOML の name、database_name、database_id を新規環境の値にし、routes の pattern、WORKSPACE_HOST、SQL の host を同じ小文字のホスト名に揃える。スキーム、ポート、パスは含めない。DB の UUID を作成結果と照合する。
4. 以下は新規の試験用 D1 にだけ実行する。既存のマイグレーションにはサンプル在庫が含まれる。初期化 SQL は一度だけ実行する。重複エラーが出たら操作を止め、接続先を確認する。

```sh
pnpm build
pnpm wrangler deploy --config wrangler.service.toml --dry-run
pnpm wrangler d1 migrations apply DB --config wrangler.service.toml --remote
pnpm wrangler d1 execute DB --config wrangler.service.toml --remote --file scripts/init-workspace.local.sql
pnpm wrangler secret put BASIC_AUTH_USER --config wrangler.service.toml
pnpm wrangler secret put BASIC_AUTH_PASSWORD --config wrangler.service.toml
pnpm wrangler deploy --config wrangler.service.toml
```

5. 専用 URL の /api/health が未認証で 401、専用の認証情報で 200 になることを確認する。試験用カテゴリを作り、別の利用先の一覧やエクスポートに含まれないことを確認する。利用先ごとの設定は非公開で管理する。

## 運用

- 入口は src/worker/service.ts。HTTPS とホストの不一致は 404。認証後に毎回 D1 を1回読み、登録先の不一致、未初期化、読み取り失敗は 503。静的ファイルも同じ検査を受ける。既存環境への自動切替はない。
- 更新時は対象の Worker 名と DB の UUID を照合し、各環境でビルド、マイグレーション、デプロイを行う。初期化 SQL は再実行しない。
- 停止時は対象のカスタムドメインを外し、DB は保持する。障害時はその Worker の直前の互換バージョンへ戻す。DB の変更は別途復旧判断が必要。
