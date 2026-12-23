/**
 * 1:1 port of dsh-layerfs Stats dashboard (`StorageVisuals.tsx` + `conversation-stats.png`):
 * Staged Storage Flow (Sankey ribbons), Store packed share bar, 4 unframed KPI facts,
 * stepped growth polyline, and interactive per-save bar chart.
 */
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Button } from "@prismshadow/penguin-ui";
import type { CommitInfo, HistoryPayload, ProjectSummary, StoreItem } from "./types.js";

function fmtBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n;
  let u = -1;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

function fmtRatio(raw: string | number | null | undefined, label: string, flatLabel: string): string {
  const n = typeof raw === "string" ? Number.parseFloat(raw) : typeof raw === "number" ? raw : NaN;
  if (!Number.isFinite(n) || n <= 0) return flatLabel;
  if (n < 1.05) return flatLabel;
  return `${n >= 10 ? n.toFixed(1) : n.toFixed(2).replace(/\.00$/, "")}× ${label}`;
}

const STAGE_HUES = [1, 2, 4, 6].map((n) => `var(--lf-bough-${n})`);

export function ProjectStatsView({
  project,
  store,
  history,
  zh,
  onRecount,
  onOpenStore,
}: {
  project: ProjectSummary | undefined;
  store: StoreItem | undefined;
  history: HistoryPayload | null;
  zh: boolean;
  onRecount: () => void;
  onOpenStore: (storeName: string) => void;
}): ReactNode {
  const tr = (z: string, e: string) => (zh ? z : e);
  const [hoverSave, setHoverSave] = useState<CommitInfo | null>(null);

  const allCommits = useMemo(() => {
    if (!history) return [] as CommitInfo[];
    const seen = new Map<string, CommitInfo>();
    for (const page of Object.values(history.pages)) {
      for (const c of page?.items ?? []) {
        if (!seen.has(c.id)) seen.set(c.id, c);
      }
    }
    return [...seen.values()].sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  }, [history]);

  const sideSaves = useMemo(
    () => allCommits.filter((c) => c.branch !== "main"),
    [allCommits],
  );
  const mainLayers = useMemo(
    () => allCommits.filter((c) => c.branch === "main"),
    [allCommits],
  );

  // Use Store-level exact stats when available, else aggregate from project commits.
  const storeStats = store?.stats;
  const logicalBytes =
    storeStats?.logical_bytes ??
    allCommits.reduce((acc, c) => acc + (c.size ?? 0), 0);
  const uniqueBytes =
    storeStats?.canonical_bytes ??
    allCommits.reduce((acc, c) => acc + (c.newCanonicalBytes ?? 0), 0);
  const packedBytes =
    storeStats?.stored_bytes ??
    allCommits.reduce((acc, c) => acc + (c.newStoredBytes ?? 0), 0);

  const stages = [
    { label: tr("逻辑快照总计", "Saved snapshots"), value: logicalBytes },
    { label: tr("去重后唯一块", "New unique"), value: uniqueBytes },
    { label: tr("压缩后存储", "Packed"), value: packedBytes },
  ];

  const maxStage = Math.max(...stages.map((s) => s.value || 0), 1);
  const stageCenter = (i: number) => ((i + 0.5) * 900) / stages.length;
  const stageHeight = (val: number) => {
    if (val <= 0) return 0;
    // Use log-damped scaling when logical >> packed (e.g. 79x dedup) so ribbons remain graceful and legible!
    const linear = val / maxStage;
    const visual = linear < 0.08 ? Math.max(0.08, Math.pow(linear, 0.35) * 0.45) : linear;
    return Math.max(visual * 116, 10);
  };

  const dedupeLabel = fmtRatio(
    storeStats?.dedupe ?? (uniqueBytes > 0 ? logicalBytes / uniqueBytes : null),
    tr("去重倍率", "deduplication"),
    tr("无重复内容", "no repeated content"),
  );
  const compressLabel = fmtRatio(
    storeStats?.compression ?? (packedBytes > 0 ? uniqueBytes / packedBytes : null),
    tr("压缩倍率", "compression"),
    tr("未额外压缩", "no compression gain"),
  );

  // Per-save packed delta series
  const saveSeries = useMemo(() => {
    const withDelta = (sideSaves.length > 0 ? sideSaves : allCommits).map((c) => ({
      commit: c,
      added: c.newStoredBytes ?? c.newCanonicalBytes ?? Math.max(0, (c.size ?? 0) * 0.001),
    }));
    let cum = 0;
    return withDelta.map((row) => {
      cum += row.added;
      return { ...row, cumulative: cum };
    });
  }, [sideSaves, allCommits]);

  const newestBars = saveSeries.slice(-16);
  const maxBar = Math.max(...newestBars.map((b) => b.added), 1);
  const avgAdded =
    saveSeries.length > 0
      ? saveSeries.reduce((s, x) => s + x.added, 0) / saveSeries.length
      : 0;
  const largestAdded = saveSeries.reduce((m, x) => Math.max(m, x.added), 0);
  const totalPackedGrowth = saveSeries[saveSeries.length - 1]?.cumulative ?? packedBytes;

  // Stepped SVG polyline points for Packed bytes over history
  const growthPath = useMemo(() => {
    if (saveSeries.length === 0) return "";
    const maxY = Math.max(totalPackedGrowth, 1);
    const W = 420;
    const H = 84;
    const pts: string[] = [];
    saveSeries.forEach((p, idx) => {
      const x = saveSeries.length === 1 ? W : (idx / (saveSeries.length - 1)) * W;
      const y = H - (p.cumulative / maxY) * (H - 12) - 4;
      if (idx === 0) {
        pts.push(`M0,${y.toFixed(1)} L${x.toFixed(1)},${y.toFixed(1)}`);
      } else {
        const prevY = H - (saveSeries[idx - 1]!.cumulative / maxY) * (H - 12) - 4;
        const stepX = Math.max(0, x - 6);
        pts.push(`L${stepX.toFixed(1)},${prevY.toFixed(1)} L${x.toFixed(1)},${y.toFixed(1)}`);
      }
    });
    return pts.join(" ");
  }, [saveSeries, totalPackedGrowth]);

  const storeTotal = store?.allocatedBytes ?? storeStats?.file_bytes ?? packedBytes;
  const projectSharePct =
    storeTotal > 0 ? Math.min(100, Math.max(4, Math.round((packedBytes / storeTotal) * 100))) : 100;
  const publicationsCount = Math.max(0, mainLayers.length - 1);

  return (
    <div className="lf-stats-dash">
      {/* 1. Staged Storage Flow (Sankey Ribbon SVG) */}
      <section className="lf-stats-panel">
        <div className="lf-flow-labels" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
          {stages.map((st, idx) => {
            const isResult = idx === stages.length - 1;
            const style = {
              "--stage": isResult ? "var(--lf-tone-info-dot)" : STAGE_HUES[idx % STAGE_HUES.length],
            } as CSSProperties;
            return (
              <div key={st.label} className="lf-stage-label" style={style}>
                <span>
                  <i />
                  {st.label}
                </span>
                <strong className="lf-num">{fmtBytes(st.value)}</strong>
              </div>
            );
          })}
        </div>

        <svg
          className="lf-flow-svg"
          viewBox="0 0 900 150"
          preserveAspectRatio="none"
          role="img"
          aria-label={tr("存储去重与压缩流图", "Storage deduplication and compression flow")}
        >
          {stages.slice(1).map((st, idx) => {
            const x0 = stageCenter(idx) + 3;
            const x1 = stageCenter(idx + 1) - 3;
            const mid = (x0 + x1) / 2;
            const h0 = stageHeight(stages[idx]!.value);
            const h1 = stageHeight(st.value);
            const isResult = idx + 1 === stages.length - 1;
            const style = {
              "--stage": isResult
                ? "var(--lf-tone-info-dot)"
                : STAGE_HUES[(idx + 1) % STAGE_HUES.length],
            } as CSSProperties;
            const d = `M${x0},${75 - h0 / 2} C${mid},${75 - h0 / 2} ${mid},${75 - h1 / 2} ${x1},${75 - h1 / 2} L${x1},${75 + h1 / 2} C${mid},${75 + h1 / 2} ${mid},${75 + h0 / 2} ${x0},${75 + h0 / 2} Z`;
            return <path key={st.label} className="lf-flow-band" d={d} style={style} />;
          })}
          {stages.map((st, idx) => {
            const h = stageHeight(st.value);
            const isResult = idx === stages.length - 1;
            const style = {
              "--stage": isResult ? "var(--lf-tone-info-dot)" : STAGE_HUES[idx % STAGE_HUES.length],
            } as CSSProperties;
            return (
              <rect
                key={st.label}
                className="lf-flow-pillar"
                style={style}
                x={stageCenter(idx) - 3}
                y={75 - h / 2}
                width="6"
                height={h}
                rx="3"
              />
            );
          })}
        </svg>

        <div
          className="lf-flow-steps"
          style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))", marginInline: "16.66%" }}
        >
          <span>{dedupeLabel}</span>
          <span>{compressLabel}</span>
        </div>
      </section>

      {/* 2. Share of Store's packed data */}
      <section className="lf-stats-panel">
        <div className="lf-stats-head">
          <h3>
            {tr(
              `在 ${store?.store ?? project?.store ?? "Store"} 中的存储占比`,
              `Share of ${store?.store ?? project?.store ?? "Store"}'s packed data`,
            )}
          </h3>
          <span className="lf-num">{fmtBytes(storeTotal)}</span>
        </div>
        <div className="lf-share-track">
          <span style={{ width: `${projectSharePct}%` }} />
        </div>
        <div className="lf-share-legend">
          <span>
            <i data-part="this" />
            <b>{project?.name ?? "project"}</b> {fmtBytes(packedBytes)} · {projectSharePct}%
          </span>
          <span>
            <i />
            {tr("元数据与其它快照", "Metadata & store overhead")}{" "}
            {fmtBytes(storeStats?.metadata_bytes ?? Math.max(0, storeTotal - packedBytes))}
          </span>
          {store && (
            <button
              type="button"
              className="lf-link-btn"
              onClick={() => onOpenStore(store.store)}
            >
              {tr("查看 Store 用量", "View Store usage")}
            </button>
          )}
        </div>
      </section>

      {/* 3. Four unframed KPI facts */}
      <section className="lf-facts">
        <div className="lf-fact">
          <span>{tr("main 最新快照", "main, latest")}</span>
          <strong>{fmtBytes(project?.size)}</strong>
        </div>
        <div className="lf-fact">
          <span>{tr("保存次数", "Saves")}</span>
          <strong>{sideSaves.length.toLocaleString()}</strong>
        </div>
        <div className="lf-fact">
          <span>{tr("文件总数", "Files in main")}</span>
          <strong>{project?.fileCount != null ? project.fileCount.toLocaleString() : "—"}</strong>
        </div>
        <div className="lf-fact">
          <span>{tr("发布至 main", "Publications to main")}</span>
          <strong>{publicationsCount.toLocaleString()}</strong>
        </div>
      </section>

      {/* 4. Growth polyline + Per-save bar chart */}
      <section className="lf-stats-pair">
        <div className="lf-stats-panel">
          <div className="lf-stats-head">
            <h3>{tr("历史存储增长趋势", "Packed bytes over history")}</h3>
          </div>
          <svg className="lf-growth-svg" viewBox="0 0 420 88" preserveAspectRatio="none">
            {growthPath ? (
              <path
                d={growthPath}
                fill="none"
                stroke="var(--lf-tone-info-dot)"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : (
              <line
                x1="0"
                y1="72"
                x2="420"
                y2="72"
                stroke="var(--ui-line)"
                strokeWidth="1.5"
              />
            )}
          </svg>
          <div className="lf-growth-ends">
            <span>{tr("首次保存", "first save")}</span>
            <span>
              <b>{fmtBytes(totalPackedGrowth)}</b>{" "}
              {tr(`共 ${saveSeries.length} 次记录`, `after ${saveSeries.length} saves`)}
            </span>
          </div>
        </div>

        <div className="lf-stats-panel">
          <div className="lf-stats-head">
            <h3>{tr("每次保存新增体积", "What each save added")}</h3>
            <span>
              {tr(`最近 ${newestBars.length} 次`, `newest ${newestBars.length}`)}
            </span>
          </div>
          <div className="lf-bars-summary">
            <span>
              <b>{fmtBytes(avgAdded)}</b> {tr("平均", "average")}
            </span>
            <span>
              <b>{fmtBytes(largestAdded)}</b> {tr("最大", "largest")}
            </span>
          </div>
          <div className="lf-bars">
            {newestBars.map((b) => {
              const pct = Math.max(8, Math.round((b.added / maxBar) * 100));
              const isMerge = Boolean(b.commit.merged);
              const isHot = hoverSave?.id === b.commit.id;
              return (
                <button
                  key={b.commit.id}
                  type="button"
                  className="lf-bar-slot"
                  aria-pressed={isHot}
                  onMouseEnter={() => setHoverSave(b.commit)}
                  onMouseLeave={() => setHoverSave(null)}
                  onFocus={() => setHoverSave(b.commit)}
                  onBlur={() => setHoverSave(null)}
                >
                  <span
                    className="lf-bar"
                    data-merge={isMerge ? "true" : undefined}
                    style={{ height: `${pct}%` }}
                  />
                </button>
              );
            })}
          </div>
          <div className="lf-bar-tip">
            {hoverSave
              ? `${hoverSave.branch} · ${hoverSave.id.slice(0, 8)} · ${hoverSave.message || tr("检查点", "Checkpoint")} · ${fmtBytes(hoverSave.newStoredBytes ?? hoverSave.newCanonicalBytes)}`
              : tr("悬停柱条查看该次提交增量", "Hover a bar to inspect that commit")}
          </div>
        </div>
      </section>

      <footer className="lf-stats-footer">
        <span className="lf-muted">
          {tr("按 Store 与各次提交计数器实时统计", "Counted from Store and commit counters")}
        </span>
        <Button size="sm" onClick={onRecount}>
          {tr("重新统计", "Recount")}
        </Button>
      </footer>
    </div>
  );
}
