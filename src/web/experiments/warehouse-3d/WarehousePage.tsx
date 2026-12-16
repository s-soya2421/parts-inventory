import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { buildRacks, matchingBinIds, matchesPart, RACKS_PER_PAGE } from "./model";
import { readWarehouse, type Snapshot } from "./reader";
import { projectScene } from "./scene";

export default function WarehousePage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [yaw, setYaw] = useState(35);
  const [zoom, setZoom] = useState(1);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => { controller.current?.abort(); }, []);

  async function load() {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(true);
    setError("");
    try {
      const next = await readWarehouse(request.signal);
      if (!request.signal.aborted) {
        setSnapshot(next); setPage(0); setSelected(null); setQuery("");
      }
    } catch (cause) {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "在庫の取得に失敗しました。");
    } finally {
      if (controller.current === request) {
        controller.current = null;
        if (!request.signal.aborted) setBusy(false);
      }
    }
  }

  const racks = useMemo(() => buildRacks(snapshot?.parts ?? []), [snapshot]);
  const searching = query.trim().length > 0;
  const matches = useMemo(() => matchingBinIds(racks, query), [racks, query]);
  const matchingRacks = racks.filter(r => r.bins.some(b => matches.has(b.id)));
  const totalPages = Math.max(1, Math.ceil(racks.length / RACKS_PER_PAGE));
  const currentPage = Math.min(page, totalPages - 1);
  const visible = racks.slice(currentPage * RACKS_PER_PAGE, (currentPage + 1) * RACKS_PER_PAGE);
  const selectedBin = racks.flatMap(r => r.bins).find(b => b.id === selected);
  const count = searching ? (snapshot?.parts.filter(p => matchesPart(p, query)).length ?? 0) : snapshot?.parts.length ?? 0;
  const scene = projectScene(visible, yaw, zoom, matches, selected, searching);

  function focusFirst(value: string) {
    setQuery(value); setSelected(null);
    if (!value.trim()) return;
    const found = matchingBinIds(racks, value);
    const index = racks.findIndex(r => r.bins.some(b => found.has(b.id)));
    if (index >= 0) setPage(Math.floor(index / RACKS_PER_PAGE));
  }
  function chooseBin(id: string) { setSelected(id); }
  function navigatePage(next: number) { setPage(next); setSelected(null); }
  function nextMatch() {
    const index = racks.findIndex((r,i) => i >= (currentPage+1)*RACKS_PER_PAGE && r.bins.some(b=>matches.has(b.id)));
    const first = index >= 0 ? index : racks.findIndex(r=>r.bins.some(b=>matches.has(b.id)));
    if(first >= 0) navigatePage(Math.floor(first/RACKS_PER_PAGE));
  }

  return (
    <div className="grid min-w-0 gap-3">
      <header className="panel-card flex flex-wrap items-start justify-between gap-3 p-4">
        <div>
          <p className="text-xs font-semibold text-app-link">実験機能 / 読み取り専用</p>
          <h1 className="text-xl font-semibold">3D倉庫検索</h1>
          <p className="mt-1 text-sm text-slate-500">保管場所・ケース番号を仮想棚に配置します。実際の棚の位置・寸法とは異なります。</p>
        </div>
        <Link className="btn" to="/parts">通常の在庫一覧へ戻る</Link>
      </header>
      <section className="panel-card grid gap-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void load()}>{busy ? "読み込み中…" : snapshot ? "在庫を再読み込み" : "在庫を読み込む"}</button>
          <p className="text-xs text-slate-500">最大1,000件 / 手動取得のみ / アーカイブ済みは除外</p>
        </div>
        {error && <p role="alert" className="text-sm text-app-danger">{error}</p>}
        {snapshot && <p role="status" className="text-sm">{snapshot.parts.length} / {snapshot.total}件を取得{snapshot.limited ? "（一部のみ。検索は取得済みデータに限定されます）" : "（検索対象）"}</p>}
        {!snapshot && <p className="text-sm text-slate-500">読み込みボタンを押すまで在庫APIへ通信しません。</p>}
        {snapshot && <>
          <label className="grid gap-1 text-sm font-medium">
            倉庫内検索
            <input className="rounded border border-slate-300 p-2" value={query} onChange={e => focusFirst(e.target.value)} placeholder="型番・部品名・カテゴリ・保管場所・ケース番号" />
          </label>
          <p className="text-sm text-slate-500">{searching ? count + "件一致 / " + matchingRacks.length + "棚" : racks.length + "棚"} ・ 緑：検索一致、橙：選択中</p>
          {searching && count === 0 && <p role="status">一致する部品が見つかりません。</p>}
          <div className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_300px]">
            <section className="min-w-0 rounded border border-slate-200 p-2">
              <div className="flex flex-wrap items-center gap-3 p-2 text-xs">
                <label className="flex items-center gap-2">回転 <input type="range" min={0} max={359} value={yaw} onChange={e=>setYaw(Number(e.target.value))} /></label>
                <label className="flex items-center gap-2">拡大 <input type="range" min={0.75} max={2.5} step={0.05} value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label>
                <button type="button" className="btn" onClick={()=>{setYaw(35);setZoom(1);}}>視点リセット</button>
              </div>
              <div className="overflow-hidden rounded bg-slate-950">
                <svg className="block h-[340px] w-full sm:h-[480px]" viewBox={scene.viewBox} aria-hidden="true">
                  {scene.faces.map(f => <polygon key={f.id} points={f.points} fill={f.fill} stroke="#0f172a" strokeWidth={0.7} onClick={f.binId ? ()=>chooseBin(f.binId!) : undefined} className={f.binId ? "cursor-pointer" : undefined} />)}
                  {scene.labels.map(l => <text key={l.id} x={l.x} y={l.y} fill="#f8fafc" stroke="#0f172a" strokeWidth={2} paintOrder="stroke" textAnchor="middle" fontSize={9} pointerEvents="none">{l.text.length>24?l.text.slice(0,24)+"…":l.text}</text>)}
                </svg>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <button type="button" className="btn" disabled={currentPage===0} onClick={()=>navigatePage(currentPage-1)}>前の区画</button>
                <span>{currentPage+1} / {totalPages} 区画</span>
                <button type="button" className="btn" disabled={currentPage+1>=totalPages} onClick={()=>navigatePage(currentPage+1)}>次の区画</button>
                {searching && count>0 && <button type="button" className="btn" onClick={nextMatch}>次の一致区画</button>}
              </div>
            </section>
            <aside className="grid content-start gap-2 rounded border border-slate-200 p-3">
              <h2 className="font-semibold">現在の区画の棚・ケース</h2>
              {visible.map(r => <section key={r.id} className="grid gap-1 border-b border-slate-200 pb-2">
                <h3 className="text-xs font-semibold [overflow-wrap:anywhere]">{r.label}</h3>
                {r.bins.map(b => <button type="button" key={b.id} aria-pressed={selected===b.id} className={"rounded border px-2 py-1.5 text-left text-xs [overflow-wrap:anywhere] "+(selected===b.id?"border-amber-500 bg-app-soft":searching&&matches.has(b.id)?"border-green-500 bg-app-soft":"border-slate-200")} onClick={()=>chooseBin(b.id)}>
                  {b.label} ・ {b.parts.length}種類 {searching&&matches.has(b.id)?"（一致）":""}
                </button>)}
              </section>)}
              {!visible.length && <p className="text-sm text-slate-500">表示する棚がありません。</p>}
            </aside>
          </div>
          {selectedBin && <section className="grid gap-2 rounded border border-slate-200 p-3">
            <h2 className="font-semibold">{selectedBin.label} の部品</h2>
            <ul className="grid gap-1">
              {selectedBin.parts.map(p=><li key={p.id} className={"flex flex-wrap justify-between gap-2 rounded px-2 py-1 text-sm "+(searching&&matchesPart(p,query)?"bg-app-soft":"")}>
                <Link className="text-app-link underline [overflow-wrap:anywhere]" to={"/parts/"+p.id}>{p.modelNumber} — {p.name}</Link>
                <span>在庫 {p.stockQuantity}</span>
              </li>)}
            </ul>
          </section>}
        </>}
      </section>
    </div>
  );
}
