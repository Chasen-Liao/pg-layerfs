import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Button, EmptyState, Input, Pill, Spinner } from "@prismshadow/penguin-ui";
import { axisSteps, placeTags } from "./graph-model.js";
import { growInspector, shrinkInspector, swapInspector } from "./history-motion.js";
import { branchParents, treeLayout, type TreeLayout, type TreeRow } from "./tree-model.js";
import type {
  CommitDetailPayload,
  DiffPayload,
  HistoryPayload,
} from "./types.js";

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

const BOUGHS = [1, 2, 3, 4, 5, 6].map((n) => `var(--lf-bough-${n})`);
const ACCENT = "var(--lf-tone-info-dot)";

export function branchColor(name: string, focus?: string): string {
  if (name === "main" || name === focus) return ACCENT;
  const family = name.startsWith("dsh.") ? name : /^[A-Za-z]+/.exec(name)?.[0] ?? name;
  let hash = 0;
  for (const c of family) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  return BOUGHS[Math.abs(hash) % BOUGHS.length]!;
}

const FOLLOW_STEPS = 400;
const GROW_RATE = 180;
const AXIS = 26;
const DRAG_EDGE = 48;
const LEFT = 20;
const TAG_ROOM = 140;
const STEP_MAX = 28;
const GAP_MAX = 36;
const GAP_ZOOMED = 42;
const MAIN_ROOM = 0.55;
const LEAF_REACH = 0.4;
const GAP_MIN = 18;

function laneGap(height: number, lanes: number, k: number): number {
  return Math.max(
    clamp((height - AXIS - 28) / (lanes + 2 * MAIN_ROOM), GAP_MIN, GAP_MAX),
    clamp(GAP_MIN + (k - 4) * 1.2, GAP_MIN, GAP_ZOOMED),
  );
}

/** Exact organic tilted leaf outline from dsh-layerfs (`HistoryGraph.tsx`). */
function leafShape(side: number, s: number): string {
  const a = side * -0.3;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const pt = (x: number, y: number) => [(x * cos - y * sin) * s, (x * sin + y * cos) * s] as const;
  const [c1x, c1y] = pt(3.4, side * 3.2);
  const [tx, ty] = pt(0.6, side * 9);
  const [c2x, c2y] = pt(-3, side * 4);
  const f = (n: number) => n.toFixed(1);
  return `q${f(c1x)} ${f(c1y)} ${f(tx)} ${f(ty)}q${f(c2x - tx)} ${f(c2y - ty)} ${f(-tx)} ${f(-ty)}z`;
}

function shortId(id: string): string {
  return id.slice(0, 12);
}

function formatClock(at: number | null | undefined): string {
  if (at == null) return "";
  try {
    return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function formatWhen(at: number | null | undefined): string {
  if (at == null) return "";
  try {
    return new Date(at).toLocaleString();
  } catch {
    return "";
  }
}

interface Hover {
  row?: TreeRow;
  branch: string;
  names?: string[];
  x: number;
  y: number;
}

interface DiffTarget {
  ref: string;
  from: string;
  branch: string;
  title: string;
  initialPath?: string;
}

export interface ProjectHistoryViewProps {
  project: string;
  history: HistoryPayload | null;
  loading: boolean;
  error: string | null;
  zh: boolean;
  onRefresh: () => void;
  onFork: (name: string, from: string) => Promise<void>;
  onOpenFile: (branch: string, filePath: string, at?: string) => void;
}

export function ProjectHistoryView({
  project,
  history,
  loading,
  error,
  zh,
  onRefresh,
  onFork,
  onOpenFile,
}: ProjectHistoryViewProps): ReactNode {
  const tr = (zhText: string, enText: string) => (zh ? zhText : enText);

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusBranch, setFocusBranch] = useState<string>("");
  const [finderOpen, setFinderOpen] = useState(false);
  const [finderQuery, setFinderQuery] = useState("");
  const [forkOpen, setForkOpen] = useState(false);
  const [forkName, setForkName] = useState("");
  const [forkBusy, setForkBusy] = useState(false);
  const [forkErr, setForkErr] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  // Interactive "Compare with" mode (exact dsh-layerfs flow)
  const [pickingFrom, setPickingFrom] = useState<{ branch: string; pin: string } | null>(null);

  const [detail, setDetail] = useState<CommitDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [diffTarget, setDiffTarget] = useState<DiffTarget | null>(null);
  const [diffData, setDiffData] = useState<DiffPayload | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffSelectedPath, setDiffSelectedPath] = useState<string | null>(null);

  const matchedHistory = history && history.project === project ? history : null;

  const laneMemory = useRef(new Map<string, number>());
  const latestLayout = useMemo(() => {
    if (!matchedHistory) return treeLayout([], {});
    const next = treeLayout(matchedHistory.branches, matchedHistory.pages, laneMemory.current);
    laneMemory.current = new Map(next.branches.map((b) => [b.name, b.lane]));
    return next;
  }, [matchedHistory]);

  const parents = useMemo(
    () =>
      matchedHistory
        ? branchParents(matchedHistory.branches, matchedHistory.pages)
        : new Map<string, string | null>(),
    [matchedHistory],
  );

  const [heldLayout, setHeldLayout] = useState<TreeLayout | null>(null);
  const layout = heldLayout ?? latestLayout;
  const latestRef = useRef(latestLayout);
  latestRef.current = latestLayout;

  const [size, setSize] = useState({ width: 0, height: 0 });
  const [cam, setCam] = useState({ k: 0, left: 0, top: 0 });
  const camRef = useRef(cam);
  const whole = useRef(false);
  const tail = useRef(false);
  const [reveal, setReveal] = useState(Infinity);
  const growing = useRef(0);
  const startedProject = useRef<string>("");
  const maskId = `tree-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [hover, setHover] = useState<Hover | null>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(
    null,
  );

  const count = layout.rows.length;
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const countRef = useRef(count);
  countRef.current = count;

  const lanes = 2 * layout.reach + 1;
  const gap = laneGap(size.height || 360, lanes, cam.k);
  const laneY = useCallback((lane: number) => (lane + Math.sign(lane) * MAIN_ROOM) * gap, [gap]);
  const reachY =
    Math.max(0, ((lanes + 2 * MAIN_ROOM) * gap + 28 - (size.height - AXIS)) / 2) +
    Math.max(0, (size.height - AXIS) / 2 - DRAG_EDGE);
  const reachRef = useRef(reachY);
  reachRef.current = reachY;

  const fitK = useCallback(
    () =>
      clamp(
        (sizeRef.current.width - LEFT - TAG_ROOM) / Math.max(1, countRef.current),
        0.05,
        STEP_MAX,
      ),
    [],
  );

  const apply = useCallback(
    (k: number, left: number, top = camRef.current.top) => {
      const fit = fitK();
      const next = clamp(k, fit, STEP_MAX);
      whole.current = next <= fit * 1.001;
      const width = LEFT + countRef.current * next + TAG_ROOM;
      const maxLeft = Math.max(0, width - sizeRef.current.width);
      const camera = {
        k: next,
        left: clamp(left, 0, maxLeft),
        top: clamp(top, -reachRef.current, reachRef.current),
      };
      tail.current = !whole.current && maxLeft > 0 && camera.left >= maxLeft - 2;
      camRef.current = camera;
      setCam(camera);
    },
    [fitK],
  );

  const zoomTo = useCallback(
    (k: number, px = sizeRef.current.width / 2) => {
      const c = camRef.current;
      const fit = fitK();
      const next = clamp(k, fit, STEP_MAX);
      apply(next, ((c.left + px - LEFT) / (c.k || fit)) * next + LEFT - px);
    },
    [apply, fitK],
  );

  const stopGrowing = useCallback(() => {
    if (!growing.current) return;
    cancelAnimationFrame(growing.current);
    growing.current = 0;
    setReveal(Infinity);
    setHeldLayout(null);
  }, []);

  /** Exact smooth grow-in reveal animation from dsh-layerfs: soft 56px gradient mask + camera tip-tracking. */
  const grow = useCallback(
    (scale?: number) => {
      stopGrowing();
      const steps = latestRef.current.rows.length;
      if (!steps || !sizeRef.current.width) return;
      const targetScale = scale ?? sizeRef.current.width / FOLLOW_STEPS;
      const k = clamp(Math.max(fitK(), targetScale), 0.05, STEP_MAX);
      const minMs = steps <= 12 ? 520 : 850;
      const time = Math.max(minMs, (steps / GROW_RATE) * 1000);
      let began = 0;
      setHeldLayout(latestRef.current);
      countRef.current = steps;
      setReveal(0);
      apply(k, 0, 0);
      const frame = (now: number) => {
        began ||= now;
        const rawT = Math.min(1, (now - began) / time);
        const done = steps < 40 ? 1 - Math.pow(1 - rawT, 2.2) : rawT;
        const at = done * steps;
        if (rawT < 1) {
          apply(k, LEFT + at * k - sizeRef.current.width * 0.8, 0);
          setReveal(at);
          growing.current = requestAnimationFrame(frame);
        } else {
          growing.current = 0;
          apply(k, Infinity, 0);
          setReveal(Infinity);
          setHeldLayout(null);
        }
      };
      growing.current = requestAnimationFrame(frame);
    },
    [apply, fitK, stopGrowing],
  );

  useEffect(() => () => cancelAnimationFrame(growing.current), []);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth && el.clientHeight) {
        setSize({ width: el.clientWidth, height: el.clientHeight });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [Boolean(matchedHistory)]);

  useEffect(() => {
    if (!size.width || !latestLayout.rows.length || !matchedHistory) return;
    if (startedProject.current !== project) {
      startedProject.current = project;
      setSelectedId(null);
      setFocusBranch("");
      setPickingFrom(null);
      const reduced =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (reduced) apply(fitK(), 0, 0);
      else grow();
    } else if (!growing.current) {
      if (whole.current) apply(fitK(), 0);
      else apply(camRef.current.k, tail.current ? Infinity : camRef.current.left);
    }
  }, [size.width, size.height, latestLayout.rows.length, project, matchedHistory, apply, fitK, grow]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      stopGrowing();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1;
      const c = camRef.current;
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        apply(c.k, c.left + e.deltaX * unit);
      } else {
        zoomTo(
          c.k * Math.exp(-e.deltaY * unit * (e.ctrlKey || e.metaKey ? 0.012 : 0.0035)),
          e.clientX - el.getBoundingClientRect().left,
        );
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [apply, zoomTo, stopGrowing, Boolean(matchedHistory)]);

  const shownId = useRef<string | null>(null);
  const userPicked = useRef(false);

  const closeInspector = useCallback(() => {
    if (rootRef.current && cardRef.current) {
      shrinkInspector(rootRef.current, cardRef.current);
    }
    setSelectedId(null);
    setFocusBranch("");
    setDetail(null);
  }, []);

  useLayoutEffect(() => {
    const before = shownId.current;
    shownId.current = selectedId;
    const picked = userPicked.current;
    userPicked.current = false;
    const root = rootRef.current;
    const card = cardRef.current;
    if (!picked || !selectedId || !root || !card || before === selectedId) return;
    if (before) swapInspector(card);
    else growInspector(root, card);
  }, [selectedId]);

  const selectedRow = selectedId ? layout.byId.get(selectedId) : undefined;
  const selectedCommit = selectedRow?.commit ?? null;
  const selectedBranchName = selectedRow
    ? focusBranch && focusBranch !== selectedRow.branch && !layout.byName.has(focusBranch)
      ? focusBranch
      : selectedRow.branch
    : "";
  const selectedLive = layout.byName.get(selectedBranchName)?.live ?? true;

  useEffect(() => {
    setDetail(null);
    setCopiedId(false);
    if (!selectedRow || !selectedCommit) return;
    let alive = true;
    setDetailLoading(true);
    fetch(
      `../api/commit?project=${encodeURIComponent(project)}&branch=${encodeURIComponent(selectedCommit.branch)}&commit=${encodeURIComponent(selectedCommit.id)}`,
      { cache: "no-store" },
    )
      .then((r) => (r.ok ? (r.json() as Promise<CommitDetailPayload>) : Promise.reject(r.status)))
      .then((d) => {
        if (alive) setDetail(d);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setDetailLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [project, selectedRow?.id, selectedCommit?.branch]);

  const openDiff = useCallback(
    async (target: DiffTarget) => {
      setDiffTarget(target);
      setDiffLoading(true);
      setDiffData(null);
      setDiffSelectedPath(target.initialPath ?? null);
      try {
        const qs = new URLSearchParams({
          project,
          ref: target.ref,
          from: target.from,
        });
        const r = await fetch(`../api/diff?${qs.toString()}`, { cache: "no-store" });
        if (r.ok) {
          const parsed = (await r.json()) as DiffPayload;
          setDiffData(parsed);
          setDiffSelectedPath((prev) =>
            prev && parsed.items.some((i) => i.path === prev)
              ? prev
              : parsed.items[0]?.path ?? null,
          );
        }
      } finally {
        setDiffLoading(false);
      }
    },
    [project],
  );

  const openSelectedDiff = (initialPath?: string) => {
    if (!selectedCommit) return;
    const base = detail?.compareBase || selectedCommit.parent || selectedCommit.base || "main";
    void openDiff({
      ref: selectedCommit.id,
      from: base,
      branch: selectedCommit.branch,
      title: tr(`提交 ${shortId(selectedCommit.id)} 的变更`, `Changes in ${shortId(selectedCommit.id)}`),
      initialPath,
    });
  };

  const focusSlot = selectedRow?.slot;
  useEffect(() => {
    const c = camRef.current;
    if (focusSlot === undefined || !size.width || !c.k) return;
    const x = LEFT + focusSlot * c.k - c.left;
    if (x < 36 || x > size.width - 36) apply(c.k, LEFT + focusSlot * c.k - size.width / 2);
  }, [focusSlot, size.width, apply]);

  const { k, top } = cam;
  const pad = k ? Math.max(0, (size.width - (LEFT + count * k + TAG_ROOM)) / 2) : 0;
  const left = cam.left - pad;
  const X = (slot: number) => LEFT + slot * k;
  const cy = AXIS + (size.height - AXIS) / 2 - top;
  const laneOf = useCallback((name: string) => layout.byName.get(name)?.lane ?? 0, [layout]);

  const lit = useMemo(() => {
    if (!focusBranch || focusBranch === "main" || !layout.byName.has(focusBranch)) return null;
    const set = new Set<string>();
    for (
      let n: string | undefined = focusBranch;
      n && n !== "main" && !set.has(n);
      n = layout.byName.get(n)?.parent
    ) {
      set.add(n);
    }
    for (let grew = true; grew; ) {
      grew = false;
      for (const b of layout.branches) {
        if (!set.has(b.name) && set.has(b.parent)) {
          set.add(b.name);
          grew = true;
        }
      }
    }
    return set;
  }, [focusBranch, layout]);

  const screen = size.width ? Math.floor(left / size.width) : 0;
  const leaf = clamp(Math.min(k / 8, (gap * LEAF_REACH) / 8.6), 0.45, 2.0);

  const shapes = useMemo(() => {
    if (!k || !size.width) return [];
    const from = ((screen - 1) * size.width - LEFT) / k;
    const to = ((screen + 3) * size.width - LEFT) / k;
    const up = leafShape(-1, leaf);
    const down = leafShape(1, leaf);
    const x = (slot: number) => LEFT + slot * k;
    return layout.branches
      .filter((b) => b.last >= from && b.fork <= to)
      .map((b) => {
        const y = laneY(b.lane);
        const yp = laneY(b.parentLane);
        const xs = x(b.first);
        const xe = Math.max(x(b.last), xs + 3);
        const dy = Math.abs(y - yp);
        const x0 = dy ? Math.max(x(b.fork), xs - clamp(dy * 0.9, 16, 72)) : x(b.fork);
        const d = xs - x0;
        let leaves = "";
        const merges: number[] = [];
        b.rows.forEach((r, i) => {
          if (r.slot < from || r.slot > to) return;
          if (r.kind === "merge") merges.push(x(r.slot));
          else leaves += `M${x(r.slot).toFixed(1)} ${y}${i % 2 ? down : up}`;
        });
        return {
          b,
          y,
          xs,
          xe,
          sprout: `M${x(b.fork).toFixed(1)} ${yp}H${x0.toFixed(1)}C${(x0 + d * 0.5).toFixed(1)} ${yp} ${(xs - d * 0.5).toFixed(1)} ${y} ${xs.toFixed(1)} ${y}`,
          run: `M${xs.toFixed(1)} ${y}H${xe.toFixed(1)}`,
          leaves,
          merges,
          knot: !dy,
        };
      });
  }, [layout, k, laneY, screen, size.width, leaf]);

  const links = useMemo(() => {
    if (!k || !size.width) return [];
    const from = (screen - 1) * size.width;
    const to = (screen + 3) * size.width;
    return layout.links.flatMap((l) => {
      const x1 = LEFT + l.from.slot * k;
      const x2 = LEFT + l.to.slot * k;
      if (x2 < from || x1 > to) return [];
      const y1 = laneY(laneOf(l.from.branch));
      const y2 = laneY(laneOf(l.to.branch));
      const d = Math.min(Math.max(1, x2 - x1), clamp(Math.abs(y2 - y1) * 0.8, 14, 70));
      return [
        {
          key: `${l.from.id}:${l.to.id}`,
          branch: l.from.branch,
          publish: l.publish,
          d: `M${x1.toFixed(1)} ${y1}H${(x2 - d).toFixed(1)}C${(x2 - d * 0.3).toFixed(1)} ${y1} ${x2.toFixed(1)} ${y1 + (y2 - y1) * 0.5} ${x2.toFixed(1)} ${y2}`,
        },
      ];
    });
  }, [layout, k, laneY, screen, size.width, laneOf]);

  const tags = useMemo(
    () => placeTags(layout.branches, k, LEFT, (name) => name, focusBranch),
    [layout, k, focusBranch],
  );

  const sideOf = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of layout.branches) {
      b.rows.forEach((r, i) => map.set(r.id, i % 2 ? 1 : -1));
    }
    return map;
  }, [layout]);

  const pick = (px: number, py: number): Hover | null => {
    if (!k) return null;
    const at = (px + left - LEFT) / k;
    const reachSteps = Math.min(200, Math.max(1, Math.ceil(10 / k)));
    let best: Hover | null = null;
    let bestD = 12;
    for (
      let s = Math.max(0, Math.floor(at - reachSteps));
      s <= Math.min(count - 1, Math.ceil(at + reachSteps));
      s++
    ) {
      const r = layout.rows[s]!;
      const x = X(s) - left;
      const y = cy + laneY(laneOf(r.branch));
      const names = layout.buds.get(r.id);
      if (names && Math.hypot(px - x, py - (y - 9)) < 7) {
        return { branch: names[0]!, names, x, y: y - 9 };
      }
      const side = r.kind === "checkpoint" ? (sideOf.get(r.id) ?? -1) * 5 * leaf : 0;
      const d = Math.min(
        Math.hypot(px - x, py - y),
        Math.hypot(px - x - 2 * leaf, py - y - side),
      );
      if (d < bestD) {
        bestD = d;
        best = { row: r, branch: r.branch, x, y };
      }
    }
    if (best) return best;
    const off = (py - cy) / gap;
    const lane = Math.sign(off) * Math.round(Math.abs(off) - MAIN_ROOM);
    if (!lane || Math.abs(py - (cy + laneY(lane))) > 6) return null;
    const b = layout.branches.find(
      (o) => o.lane === lane && at >= o.first - 0.5 && at <= o.last + 0.5,
    );
    return b ? { branch: b.name, x: px, y: cy + laneY(lane) } : null;
  };

  const localPos = (e: { clientX: number; clientY: number }) => {
    const r = hostRef.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };

  const selectNode = (id: string, br: string) => {
    if (pickingFrom && id !== pickingFrom.pin) {
      const target = pickingFrom;
      setPickingFrom(null);
      void openDiff({
        from: target.pin,
        ref: id,
        branch: br,
        title: tr(
          `对比 ${shortId(target.pin)} → ${shortId(id)}`,
          `Compare ${shortId(target.pin)} → ${shortId(id)}`,
        ),
      });
      return;
    }
    userPicked.current = true;
    setSelectedId(id);
    setFocusBranch(br);
  };

  const selectBranch = (name: string) => {
    const b = history?.branches.find((x) => x.name === name);
    const head = b?.head ?? b?.forkedFrom ?? null;
    if (pickingFrom && head && head !== pickingFrom.pin) {
      const target = pickingFrom;
      setPickingFrom(null);
      setFinderOpen(false);
      void openDiff({
        from: target.pin,
        ref: head,
        branch: name,
        title: tr(
          `对比 ${shortId(target.pin)} → ${name}`,
          `Compare ${shortId(target.pin)} → ${name}`,
        ),
      });
      return;
    }
    userPicked.current = true;
    setFocusBranch(name);
    const target = (b?.head && layout.byId.has(b.head) ? b.head : b?.forkedFrom) ?? null;
    setSelectedId(target);
    setFinderOpen(false);
  };

  const startDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button || (e.target as Element).closest("[data-branch-tag], button")) return;
    e.preventDefault();
    stopGrowing();
    hostRef.current!.focus({ preventScroll: true });
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      left: camRef.current.left,
      top: camRef.current.top,
      moved: false,
    };
    hostRef.current!.setPointerCapture(e.pointerId);
  };

  const moveDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) {
      if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 4) d.moved = true;
      if (d.moved) {
        setHover(null);
        apply(camRef.current.k, d.left - (e.clientX - d.x), d.top - (e.clientY - d.y));
      }
      return;
    }
    if ((e.target as Element).closest("[data-branch-tag], button")) {
      setHover(null);
      return;
    }
    const next = pick(...localPos(e));
    setHover((h) =>
      h?.row === next?.row && h?.branch === next?.branch && !next?.names === !h?.names ? h : next,
    );
  };

  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    const hit = pick(...localPos(e));
    if (hit?.row) selectNode(hit.row.id, hit.row.branch);
    else if (hit) selectBranch(hit.branch);
  };

  const stepSelection = (by: number): boolean => {
    if (!selectedRow) return false;
    const rows =
      selectedRow.branch === "main"
        ? layout.layers
        : layout.byName.get(selectedRow.branch)?.rows;
    const next = rows?.[rows.indexOf(selectedRow) + by];
    if (next) selectNode(next.id, next.branch);
    return !!next;
  };

  const handleForkSubmit = async () => {
    const clean = forkName.trim();
    if (!clean) return;
    setForkBusy(true);
    setForkErr(null);
    try {
      await onFork(clean, focusBranch || "main");
      setForkName("");
      setForkOpen(false);
    } catch (e) {
      setForkErr(e instanceof Error ? e.message : String(e));
    } finally {
      setForkBusy(false);
    }
  };

  const copyId = async (id: string) => {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1400);
    } catch {
      // Clipboard unavailable.
    }
  };

  const first = Math.max(0, Math.floor((left - LEFT) / (k || 1)));
  const last = Math.min(count - 1, Math.ceil((left + size.width - LEFT) / (k || 1)));
  const ticks = axisSteps(first, last, count, k);
  const dim = (name: string) => !!lit && !lit.has(name);
  const mainEnd = Math.max(
    layout.layers[layout.layers.length - 1]?.slot ?? 0,
    layout.rows.length - 1,
  );
  let lastLayerLabel = -Infinity;
  const inView = Math.min(count, Math.round(size.width / (k || 1)));
  const sideBranchesCount = (matchedHistory?.branches ?? []).filter((b) => b.name !== "main").length;
  const checkpointsCount = Math.max(0, layout.rows.length - layout.layers.length);

  if (loading && !matchedHistory) {
    return (
      <div className="lf-center-state">
        <Spinner label={tr("正在构建提交树…", "Reading history tree…")} />
      </div>
    );
  }

  if (error && !matchedHistory) {
    return (
      <div className="lf-center-state">
        <EmptyState
          title={tr("读取提交历史失败", "Could not read history")}
          description={error}
          action={<Button onClick={onRefresh}>{tr("重试", "Retry")}</Button>}
        />
      </div>
    );
  }

  const filteredBranches = (matchedHistory?.branches ?? []).filter((b) =>
    b.name.toLowerCase().includes(finderQuery.toLowerCase()),
  );
  const activeDiffFile = diffData?.items.find((i) => i.path === diffSelectedPath) ?? diffData?.items[0] ?? null;

  return (
    <div
      ref={rootRef}
      className="lf-history-view"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          if (diffTarget) setDiffTarget(null);
          else if (pickingFrom) setPickingFrom(null);
          else if (finderOpen) setFinderOpen(false);
          else if (selectedId) closeInspector();
        }
      }}
    >
      {pickingFrom && (
        <div role="status" className="lf-picking-bar">
          <span>
            {tr(
              `请在树上点击另一个提交或分支，与 ${shortId(pickingFrom.pin)} 对比`,
              `Pick another commit or branch in the tree to compare with ${shortId(pickingFrom.pin)}`,
            )}
          </span>
          <Button size="sm" onClick={() => setPickingFrom(null)}>
            {tr("取消", "Cancel")}
          </Button>
        </div>
      )}

      {/* Exact dsh-layerfs history toolbar: legend left, zoom & tools right */}
      <div className="lf-history-bar">
        <div className="lf-legend">
          <span className="lf-legend-count lf-num">
            {tr(
              `${sideBranchesCount} 分支 · ${checkpointsCount} 检查点 · ${layout.layers.length} 层`,
              `${sideBranchesCount} ${sideBranchesCount === 1 ? "Branch" : "Branches"} · ${checkpointsCount} checkpoints · ${layout.layers.length} ${layout.layers.length === 1 ? "Layer" : "Layers"}`,
            )}
          </span>
          <span className="lf-legend-item">
            <i className="lf-legend-trunk" />
            {tr("主干 Layer", "Layer on main")}
          </span>
          <span className="lf-legend-item">
            <svg width="12" height="14" viewBox="-4 -11 12 14" aria-hidden="true">
              <path
                className="lf-legend-leaf"
                d="M0 0q4.6 -0.6 5.7 -7q-4.8 1.5 -5.7 7z"
              />
            </svg>
            {tr("检查点", "Checkpoint")}
          </span>
          <span className="lf-legend-item">
            <i className="lf-legend-merge" />
            {tr("合并", "Merge")}
          </span>
          <span className="lf-legend-item">
            <i className="lf-legend-publish" />
            {tr("发布", "Publish")}
          </span>
          <span className="lf-legend-item">
            <i className="lf-legend-dead" />
            {tr("未合入 main", "Never reached main")}
          </span>
        </div>

        <div className="lf-history-dock">
          <div className="lf-map-controls" role="group" aria-label={tr("缩放控制", "Zoom controls")}>
            <button
              type="button"
              onClick={() => {
                stopGrowing();
                zoomTo(k / 1.8);
              }}
              aria-label={tr("缩小", "Zoom out")}
              title={tr("缩小 (-)", "Zoom out (-)")}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
            <span className="lf-zoom-value lf-num">
              {tr(`视野内 ${inView}`, `${inView.toLocaleString()} in view`)}
            </span>
            <button
              type="button"
              onClick={() => {
                stopGrowing();
                zoomTo(k * 1.8);
              }}
              aria-label={tr("放大", "Zoom in")}
              title={tr("放大 (+)", "Zoom in (+)")}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M8 2.5v11M2.5 8h11" fill="none" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => {
                stopGrowing();
                apply(fitK(), 0, 0);
              }}
              aria-label={tr("适应全览", "Fit all")}
              title={tr("适应全览 (0)", "Fit all (0)")}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <path
                  d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
            <button
              type="button"
              onClick={() => grow()}
              aria-label={tr("重播生长动画", "Replay tree animation")}
              title={tr("重播生长动画", "Replay grow animation")}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <polygon points="5,3.5 13,8 5,12.5" fill="currentColor" />
              </svg>
            </button>
            <button
              type="button"
              aria-pressed={Boolean(pickingFrom)}
              disabled={!history?.branches.length}
              title={tr("对比两个分支/提交", "Compare two commits or branches")}
              onClick={() => {
                const other = history?.branches.find((b) => b.name !== "main");
                const main = history?.branches.find((b) => b.name === "main");
                if (selectedCommit) {
                  setPickingFrom({ branch: selectedCommit.branch, pin: selectedCommit.id });
                } else if (other?.head && main?.head) {
                  void openDiff({
                    from: main.head,
                    ref: other.head,
                    branch: other.name,
                    title: tr(`对比 main → ${other.name}`, `Compare main → ${other.name}`),
                  });
                }
              }}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <rect x="2" y="2.5" width="4.5" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" />
                <rect x="9.5" y="2.5" width="4.5" height="11" rx="1" fill="none" stroke="currentColor" strokeWidth="1.3" />
              </svg>
            </button>
            <button
              type="button"
              aria-pressed={finderOpen}
              onClick={() => setFinderOpen((v) => !v)}
              title={tr("分支查找", "Find branch")}
            >
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="4.5" cy="3.5" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="4.5" cy="12.5" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <circle cx="11.5" cy="6.5" r="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                <path d="M4.5 5v6M4.5 10.5c0-2 7-1 7-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              </svg>
              <span className="lf-num">{history?.branches.length ?? 0}</span>
            </button>
            <button
              type="button"
              aria-pressed={forkOpen}
              onClick={() => setForkOpen((v) => !v)}
              title={tr("从当前分支 Fork 新分支", "Fork a new branch")}
            >
              {tr("+ 新分支", "+ Fork")}
            </button>
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label={tr("刷新", "Refresh")}
              title={tr("刷新历史", "Refresh history")}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 16 16"
                aria-hidden="true"
                className={loading ? "lf-spin" : undefined}
              >
                <path
                  d="M13 8a5 5 0 1 1-1.4-3.5M13 2.5v3h-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {forkOpen && (
        <div className="lf-fork-strip">
          <Input
            size="sm"
            placeholder={tr(
              `从 ${focusBranch || "main"} 分叉新分支，如 feat-demo`,
              `Fork from ${focusBranch || "main"}, e.g. feat-demo`,
            )}
            value={forkName}
            onChange={(e) => setForkName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleForkSubmit();
            }}
          />
          <Button
            size="sm"
            variant="primary"
            loading={forkBusy}
            disabled={!forkName.trim()}
            onClick={() => void handleForkSubmit()}
          >
            {tr("创建分支", "Create branch")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setForkOpen(false)}>
            {tr("取消", "Cancel")}
          </Button>
          {forkErr && <span className="lf-err-inline">{forkErr}</span>}
        </div>
      )}

      {finderOpen && (
        <div className="lf-finder-pop" role="dialog" aria-label={tr("查找分支", "Find branch")}>
          <div className="lf-finder-search">
            <Input
              size="sm"
              autoFocus
              placeholder={tr("搜索分支名称…", "Search branches…")}
              value={finderQuery}
              onChange={(e) => setFinderQuery(e.target.value)}
            />
            <button
              type="button"
              className="lf-icon-btn"
              onClick={() => setFinderOpen(false)}
              aria-label={tr("关闭", "Close")}
            >
              ×
            </button>
          </div>
          <div className="lf-finder-list">
            {filteredBranches.map((b) => {
              const children = (history?.branches ?? []).filter(
                (c) => parents.get(c.name) === b.name,
              ).length;
              return (
                <button
                  key={b.name}
                  type="button"
                  className="lf-finder-row"
                  data-active={focusBranch === b.name ? "" : undefined}
                  onClick={() => selectBranch(b.name)}
                >
                  <span
                    className="lf-swatch"
                    style={{ background: branchColor(b.name, focusBranch) }}
                  />
                  <span className="lf-truncate">{b.name}</span>
                  {children > 0 && <span className="lf-muted lf-num">+{children}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Stage: organic SVG commit tree + borderless editorial FLIP Inspector */}
      <div className="lf-stage">
        <div className="lf-map">
          <div
            ref={hostRef}
            className={`lf-graph${hover ? " pointing" : ""}`}
            tabIndex={0}
            aria-label={tr("LayerFS 提交历史树", "LayerFS history tree")}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onPointerLeave={() => setHover(null)}
            onKeyDown={(e) => {
              if ((e.target as Element).closest("[data-branch-tag]")) return;
              stopGrowing();
              if (e.key === "+" || e.key === "=") zoomTo(k * 1.5);
              else if (e.key === "-") zoomTo(k / 1.5);
              else if (e.key === "0") apply(fitK(), 0, 0);
              else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                if (!stepSelection(e.key === "ArrowRight" ? 1 : -1)) {
                  apply(k, cam.left + (e.key === "ArrowRight" ? 120 : -120));
                }
              } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                apply(k, cam.left, top + (e.key === "ArrowDown" ? 60 : -60));
              } else return;
              e.preventDefault();
            }}
          >
            <svg className="lf-canvas" width={size.width} height={size.height}>
              <g transform={`translate(${-left},0)`}>
                {ticks.map((n) => (
                  <g key={n}>
                    <line
                      className="lf-tick-line"
                      x1={X(n)}
                      x2={X(n)}
                      y1={AXIS}
                      y2={size.height}
                    />
                    <text
                      className="lf-tick-label"
                      x={X(n)}
                      y={AXIS / 2 + 4}
                      textAnchor="middle"
                    >
                      #{n.toLocaleString()}
                      {formatClock(layout.rows[n]?.commit?.at)
                        ? ` · ${formatClock(layout.rows[n]?.commit?.at)}`
                        : ""}
                    </text>
                  </g>
                ))}
              </g>

              {reveal !== Infinity ? (
                <defs>
                  <linearGradient
                    id={`${maskId}-fade`}
                    gradientUnits="userSpaceOnUse"
                    x1={X(reveal) - 56}
                    x2={X(reveal)}
                    y1={0}
                    y2={0}
                  >
                    <stop offset="0" stopColor="#fff" />
                    <stop offset="1" stopColor="#000" />
                  </linearGradient>
                  <mask
                    id={maskId}
                    maskUnits="userSpaceOnUse"
                    x={left - 10}
                    y={-size.height}
                    width={size.width + 20}
                    height={size.height * 2}
                  >
                    <rect
                      x={left - 10}
                      y={-size.height}
                      width={Math.max(0, X(reveal) - left + 10)}
                      height={size.height * 2}
                      fill={`url(#${maskId}-fade)`}
                    />
                  </mask>
                </defs>
              ) : null}

              <g
                transform={`translate(${-left},${cy})`}
                mask={reveal !== Infinity ? `url(#${maskId})` : undefined}
              >
                {links.map((l) => (
                  <path
                    key={l.key}
                    className={`${l.publish ? "lf-publish-path" : "lf-merge-path"}${lit ? (dim(l.branch) ? " dimmed" : " lit") : ""}`}
                    style={{ "--bough": branchColor(l.branch, focusBranch) } as CSSProperties}
                    d={l.d}
                  />
                ))}

                {[false, true].map((live) =>
                  shapes
                    .filter((s) => s.b.live === live)
                    .map((s) => (
                      <g
                        key={s.b.name}
                        data-branch={s.b.name}
                        style={{ "--bough": branchColor(s.b.name, focusBranch) } as CSSProperties}
                        className={`lf-bough${!s.b.live ? " dead" : ""}${dim(s.b.name) ? " dimmed" : ""}${hover?.branch === s.b.name || focusBranch === s.b.name ? " hot" : ""}`}
                      >
                        <path
                          className={s.b.partial ? "lf-unloaded-path" : "lf-fork-path"}
                          d={s.sprout}
                        />
                        <path className="lf-branch-path" d={s.run} />
                        {s.leaves ? <path className="lf-leaves" d={s.leaves} /> : null}
                        {s.knot ? (
                          <circle className="lf-knot" cx={s.xs} cy={s.y} r={clamp(k, 2, 3)} />
                        ) : null}
                        {s.merges.map((x) => (
                          <circle
                            key={x}
                            className="lf-merge-ring"
                            cx={x}
                            cy={s.y}
                            r={clamp(k * 1.2, 2.2, 4.5)}
                          />
                        ))}
                      </g>
                    )),
                )}

                {count > 0 && (
                  <path className="lf-main-line" d={`M${X(0)} 0H${X(mainEnd)}`} />
                )}
                {layout.layers
                  .filter((r) => r.slot >= first - 20 && r.slot <= last + 20)
                  .map((r) => {
                    const labelled = r.n !== undefined && X(r.slot) - lastLayerLabel > 30;
                    if (labelled) lastLayerLabel = X(r.slot);
                    return (
                      <g
                        key={r.id}
                        data-history-node={r.id}
                        transform={`translate(${X(r.slot)},0)`}
                      >
                        <rect
                          className="lf-layer-band"
                          x={-4}
                          y={-11}
                          width={8}
                          height={22}
                          rx={4}
                        />
                        {labelled ? (
                          <text className="lf-layer-label" y={25} textAnchor="middle">
                            L{r.n}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}

                {[...layout.buds.entries()].map(([id, names]) => {
                  const r = layout.byId.get(id)!;
                  if (r.slot < first - 20 || r.slot > last + 20) return null;
                  return (
                    <circle
                      key={id}
                      className="lf-bud"
                      style={{ "--bough": branchColor(names[0]!, focusBranch) } as CSSProperties}
                      cx={X(r.slot)}
                      cy={laneY(laneOf(r.branch)) - 9}
                      r={3.2}
                    />
                  );
                })}

                {tags.map(({ b, x, w, text }) => {
                  if (x - left > size.width || x + w - left < 0) return null;
                  const bough = branchColor(b.name, focusBranch);
                  return (
                    <g
                      key={b.name}
                      data-branch-tag={b.name}
                      role="button"
                      tabIndex={0}
                      className={`lf-branch-tag${!b.live ? " dead" : ""}${dim(b.name) ? " dimmed" : ""}`}
                      style={{ "--bough": bough } as CSSProperties}
                      transform={`translate(${x},${laneY(b.lane)})`}
                      onClick={() => selectBranch(b.name)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectBranch(b.name);
                        }
                      }}
                    >
                      <rect className="lf-tag-hit" x={-4} y={-12} width={w + 8} height={24} />
                      <rect className="lf-tag-body" x={0} y={-9} width={w} height={18} rx={4} />
                      <text x={7} y={3.5}>
                        {text}
                      </text>
                    </g>
                  );
                })}

                {selectedRow ? (
                  <circle
                    className="lf-selected-ring"
                    data-history-selected={selectedRow.id}
                    cx={X(selectedRow.slot)}
                    cy={laneY(laneOf(selectedRow.branch))}
                    r={9.5}
                  />
                ) : null}
              </g>
            </svg>

            {hover ? (
              <div
                className="lf-tip"
                role="status"
                style={{
                  left: clamp(hover.x + 16, 8, Math.max(8, size.width - 332)),
                  top: hover.y + 20 > size.height - 80 ? hover.y - 72 : hover.y + 18,
                }}
              >
                {hover.names ? (
                  <span>
                    {tr(
                      `空分支 (${hover.names.length})：${hover.names.join(", ")}`,
                      `${hover.names.length} empty: ${hover.names.join(", ")}`,
                    )}
                  </span>
                ) : hover.row ? (
                  <>
                    <b>{hover.row.branch}</b>{" "}
                    <span>
                      #{hover.row.slot}
                      {formatClock(hover.row.commit?.at)
                        ? ` · ${formatClock(hover.row.commit?.at)}`
                        : ""}{" "}
                      · {shortId(hover.row.id)}
                    </span>
                    <div className="lf-tip-msg">
                      {hover.row.commit?.message ||
                        (hover.row.kind === "layer"
                          ? tr("主干 Layer", "Layer on main")
                          : tr("检查点", "Checkpoint"))}
                    </div>
                    {hover.row.commit?.caller && (
                      <div className="lf-tip-author">{hover.row.commit.caller}</div>
                    )}
                  </>
                ) : (
                  <>
                    <b>{hover.branch}</b>{" "}
                    <span>
                      {tr(
                        `${layout.byName.get(hover.branch)?.rows.length ?? 0} 个检查点`,
                        `${layout.byName.get(hover.branch)?.rows.length ?? 0} checkpoints`,
                      )}
                    </span>
                  </>
                )}
              </div>
            ) : null}
          </div>

          {/* Borderless editorial FLIP Inspector (matching project-commit.png 1:1) */}
          {selectedRow && (
            <aside
              ref={cardRef}
              className="lf-inspector"
              aria-label={tr("提交详情", "Commit details")}
            >
              <button
                type="button"
                className="lf-inspector-close"
                aria-label={tr("关闭详情", "Close details")}
                onClick={closeInspector}
              >
                ×
              </button>
              <span className="lf-eyebrow" data-inspector-head="">
                {selectedRow.kind === "layer"
                  ? tr("主干 Layer", "Layer on main")
                  : selectedRow.kind === "merge"
                    ? tr("合并检查点", "Merge")
                    : tr("检查点", "Checkpoint")}
              </span>
              <h3>{detail?.item.message || selectedCommit?.message || selectedBranchName}</h3>

              <dl className="lf-dl">
                <dt>{tr("分支", "Branch")}</dt>
                <dd>{selectedBranchName}</dd>
                <dt>ID</dt>
                <dd className="lf-id-row">
                  <span className="lf-mono">{shortId(selectedRow.id)}</span>
                  <button
                    type="button"
                    className="lf-copy-btn"
                    title={tr("复制完整 Commit ID", "Copy full commit ID")}
                    onClick={() => void copyId(selectedRow.id)}
                  >
                    {copiedId ? tr("已复制", "Copied") : "⧉"}
                  </button>
                </dd>
                {(detail?.item.caller || selectedCommit?.caller) && (
                  <>
                    <dt>{tr("作者", "Author")}</dt>
                    <dd>{detail?.item.caller || selectedCommit?.caller}</dd>
                  </>
                )}
                {selectedCommit?.at && (
                  <>
                    <dt>{tr("时间", "When")}</dt>
                    <dd className="lf-num">{formatWhen(selectedCommit.at)}</dd>
                  </>
                )}
              </dl>

              {!selectedLive && (
                <p className="lf-inspector-note">
                  {tr("尚未合入主干 main", "Never reached main")}
                </p>
              )}
              {selectedCommit?.base && (
                <p className="lf-inspector-note">
                  {tr("基准 Layer：", "Base layer: ")}{" "}
                  <code className="lf-mono">{shortId(selectedCommit.base)}</code>
                </p>
              )}
              {selectedCommit?.sourceBranch && (
                <p className="lf-inspector-note">
                  {tr("来源分支：", "Source branch: ")} {selectedCommit.sourceBranch}
                </p>
              )}

              {selectedCommit && (
                <div className="lf-inspector-changes">
                  <h4>{tr("变更路径", "Changed paths")}</h4>
                  {detailLoading ? (
                    <Spinner size="sm" label={tr("读取变更…", "Reading changes…")} />
                  ) : detail?.changes && detail.changes.length > 0 ? (
                    <ul className="lf-change-list">
                      {detail.changes.map((c) => (
                        <li key={c.path}>
                          <button
                            type="button"
                            className="lf-path-btn"
                            onClick={() => openSelectedDiff(c.path)}
                          >
                            <code className="lf-truncate">{c.path}</code>
                            <Pill
                              tone={
                                /add/i.test(c.kind)
                                  ? "success"
                                  : /del|rem/i.test(c.kind)
                                    ? "danger"
                                    : "neutral"
                              }
                            >
                              {c.kind}
                            </Pill>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="lf-inspector-note">
                      {selectedRow.kind === "layer" && !selectedCommit.parent
                        ? tr("初始导入快照", "Initial import snapshot")
                        : tr("无文件差异", "No file changes")}
                    </p>
                  )}

                  <div className="lf-inspector-actions">
                    <Button size="sm" onClick={() => openSelectedDiff()}>
                      {tr("查看 Diff", "View diff")}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() =>
                        setPickingFrom({ branch: selectedCommit.branch, pin: selectedCommit.id })
                      }
                    >
                      {tr("对比…", "Compare with")}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => onOpenFile(selectedCommit.branch, "/", selectedCommit.id)}
                    >
                      {tr("浏览文件", "Open in Files")}
                    </Button>
                  </div>
                </div>
              )}
            </aside>
          )}
        </div>
      </div>

      {/* 2-Pane Split Diff Modal (matching project-diff.png 1:1) */}
      {diffTarget && (
        <div
          className="lf-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDiffTarget(null);
          }}
        >
          <div className="lf-modal lf-modal-wide" role="dialog" aria-modal="true">
            <div className="lf-modal-head">
              <h3 className="lf-modal-title">{diffTarget.title}</h3>
              <button
                type="button"
                className="lf-icon-btn"
                onClick={() => setDiffTarget(null)}
                aria-label={tr("关闭", "Close")}
              >
                ×
              </button>
            </div>
            <div className="lf-diff-modal-body">
              {diffLoading ? (
                <div className="lf-center-state">
                  <Spinner label={tr("正在读取差异…", "Loading diff…")} />
                </div>
              ) : diffData && diffData.items.length > 0 ? (
                <div className="lf-diff-split">
                  <div className="lf-diff-sidebar">
                    <div className="lf-diff-sidebar-head">
                      <span>{tr("变更路径", "Changed paths")}</span>
                      <span className="lf-muted lf-num">
                        {diffData.items.length} {tr("项", "changed")}
                      </span>
                    </div>
                    <ul className="lf-diff-tree">
                      {diffData.items.map((item) => (
                        <li key={item.path}>
                          <button
                            type="button"
                            className="lf-diff-tree-row"
                            data-active={activeDiffFile?.path === item.path ? "" : undefined}
                            onClick={() => setDiffSelectedPath(item.path)}
                          >
                            <span className="lf-truncate">{item.path}</span>
                            <Pill
                              tone={
                                /add/i.test(item.change || "")
                                  ? "success"
                                  : /del|rem/i.test(item.change || "")
                                    ? "danger"
                                    : "neutral"
                              }
                            >
                              {item.change || "modified"}
                            </Pill>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="lf-diff-pane">
                    {activeDiffFile ? (
                      <>
                        <div className="lf-diff-pane-head">
                          <span className="lf-mono lf-truncate">{activeDiffFile.path}</span>
                          <Button
                            size="sm"
                            onClick={() => {
                              const p = activeDiffFile.path;
                              const br = diffTarget.branch;
                              const pin = diffTarget.ref;
                              setDiffTarget(null);
                              onOpenFile(br, p, pin);
                            }}
                          >
                            {tr("在此提交打开", "Open at this commit")}
                          </Button>
                        </div>
                        <div className="lf-diff-card">
                          {activeDiffFile.hunks && activeDiffFile.hunks.length > 0 ? (
                            <div className="lf-diff-code">
                              {activeDiffFile.hunks.map((line, i) => (
                                <div
                                  key={i}
                                  className={`lf-diff-line lf-diff-${line.op === "+" ? "add" : line.op === "-" ? "del" : "ctx"}`}
                                >
                                  <span className="lf-diff-sign">{line.op}</span>
                                  <span className="lf-diff-text">{line.text}</span>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <div className="lf-muted lf-pad-sm">
                              {tr("（二进制文件或仅元数据变更）", "(Binary or metadata-only change)")}
                            </div>
                          )}
                        </div>
                      </>
                    ) : null}
                  </div>
                </div>
              ) : (
                <div className="lf-center-state">
                  <EmptyState dashed title={tr("没有可显示的文本差异", "No text diff available")} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
