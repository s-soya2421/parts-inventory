import { Component, lazy, Suspense, type ReactNode } from "react";
import { Link } from "react-router-dom";

const WarehousePage = lazy(() => import("./WarehousePage"));

class ExperimentBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (this.state.failed) return (
      <section className="panel-card grid gap-3 p-4" role="alert">
        <p>3D倉庫の読み込みに失敗しました。通常の在庫一覧は引き続き利用できます。</p>
        <Link className="btn justify-self-start" to="/parts">在庫一覧に戻る</Link>
      </section>
    );
    return this.props.children;
  }
}

export function WarehouseExperimentRoute() {
  return (
    <ExperimentBoundary>
      <Suspense fallback={<p role="status">3D倉庫を読み込み中…</p>}>
        <WarehousePage />
      </Suspense>
    </ExperimentBoundary>
  );
}
