import type { TreeBranch } from "./tree-model.js";

export interface PlacedTag {
  b: TreeBranch;
  x: number;
  w: number;
  text: string;
}

export const tagWidth = (text: string): number => text.length * 7.3 + 14;

export function placeTags(
  branches: readonly TreeBranch[],
  k: number,
  left: number,
  label: (name: string) => string,
  selected?: string,
): PlacedTag[] {
  if (!k) return [];
  const spans = branches.map((b) => ({
    b,
    xs: left + Math.max(b.fork, b.first - 3) * k,
    xe: Math.max(left + b.last * k, left + b.first * k + 3),
  }));
  const byLane = new Map<number, typeof spans>();
  for (const s of spans) {
    const list = byLane.get(s.b.lane);
    if (list) list.push(s);
    else byLane.set(s.b.lane, [s]);
  }
  const carrier = new Map<string, TreeBranch>();
  for (const b of branches) {
    if (b.lane && b.lane === b.parentLane && b.parent !== "main") {
      const kept = carrier.get(b.parent);
      if (!kept || b.first < kept.first) carrier.set(b.parent, b);
    }
  }
  const taken = new Map<number, { x: number; w: number }[]>();
  const take = (lane: number, x: number, w: number) => {
    const list = taken.get(lane);
    if (list) list.push({ x, w });
    else taken.set(lane, [{ x, w }]);
  };
  const placed = new Map<string, PlacedTag>();
  const carried: TreeBranch[] = [];
  for (const s of [...spans].sort((p, q) => q.b.rows.length - p.b.rows.length)) {
    const text = label(s.b.name);
    const w = tagWidth(text);
    const x = s.xe + 8;
    const blockers = byLane
      .get(s.b.lane)!
      .filter((o) => o !== s && o.xs < x + w + 4 && x < o.xe);
    const covered = taken.get(s.b.lane)?.some((o) => o.x < x + w + 6 && x < o.x + o.w + 6);
    if (blockers.length && carrier.has(s.b.name)) {
      carried.push(s.b);
      continue;
    }
    if ((blockers.length || covered) && s.b.name !== selected) continue;
    take(s.b.lane, x, w);
    placed.set(s.b.name, { b: s.b, x, w, text });
  }
  const groupEnd = new Map<string, number>();
  const depth = (b: TreeBranch): number => {
    let n = 0;
    for (let c = carrier.get(b.name); c; c = carrier.get(c.name)) n++;
    return n;
  };
  for (const b of carried.sort((p, q) => depth(p) - depth(q))) {
    let end: TreeBranch | undefined = carrier.get(b.name);
    while (end && !placed.has(end.name) && carrier.get(end.name)) end = carrier.get(end.name);
    const anchor = end ? placed.get(end.name) : undefined;
    if (!anchor) continue;
    const text = label(b.name);
    const w = tagWidth(text);
    const x = groupEnd.get(anchor.b.name) ?? anchor.x + anchor.w + 4;
    groupEnd.set(anchor.b.name, x + w + 4);
    take(b.lane, x, w);
    placed.set(b.name, { b, x, w, text });
  }
  return [...placed.values()];
}

const TICK_PX = 104;

export function axisSteps(first: number, last: number, count: number, k: number): number[] {
  if (!k || count < 2) return [];
  const tick =
    [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000].find((n) => n * k >= TICK_PX) ?? 25000;
  const steps: number[] = [];
  if (count > tick) {
    for (let n = Math.ceil(first / tick) * tick; n <= last; n += tick) steps.push(n);
  }
  const newest = count - 1;
  if (newest < first || newest > last || steps.includes(newest)) return steps;
  const before = steps[steps.length - 1];
  if (before !== undefined && (newest - before) * k < TICK_PX) steps.pop();
  steps.push(newest);
  return steps;
}
