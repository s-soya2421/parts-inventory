# 3D倉庫検索（実験・読み取り専用）

アクセス: `/experiments/warehouse-3d`。既存メニューに露出せず、利用者がURLを明示的に開く方式。通常のBasic認証の保護下。データ取得は利用者のボタン操作時のみ。

## 隔離
- 実装: `src/web/experiments/warehouse-3d/`。既存機能からの接点は `src/web/App.tsx` のimportと専用Routeだけ。
- React.lazy / Suspense / 専用Error Boundary。通常ルートで実験本体の読み込み・API呼び出しは行わない。
- 既存GET /api/partsのみ利用。最大200件×5ページを順次取得し、アーカイブ済みは除外。中断可能、ポーリング・再試行・書き込みなし。共有APIキャッシュ、DB、Worker、設定、依存関係、lockfile、グローバルCSSは変更しない。
- 1000件を超える場合や取得中の並行更新で全件取得できない場合は、取得済み件数と総件数を明示する。検索は取得済みスナップショット内のみ。実際の倉庫座標はなく、保管場所とケース番号から仮想配置する。
- 3D投影はSVG、回転・拡大とケース選択。3Dエンジン依存なし。通常の詳細画面へのリンクのみ。
- 既存機能と同じビルド・オリジンを共有するため、ビルド時の影響を完全に排除できるわけではない。CIとプレビューで検証してから本番公開する。

## 削除手順
1. App.tsxからWarehouseExperimentRouteのimportと /experiments/warehouse-3d のRouteを削除。
2. src/web/experiments/warehouse-3d/、tests/web/warehouse-3d.test.ts、本ドキュメントを削除。
3. pnpm lint、pnpm test、pnpm build を実行。通常の在庫一覧・詳細を確認。
DB復元・移行・依存関係削除・Cloudflare設定変更は不要。
