import {
  boxOf,
  cancelMotion,
  EASE_MOVE,
  EASE_OPEN,
  fade,
  FADE_MS,
  morph,
  motionMs,
  reducedMotion,
  refresh,
  type Box,
} from "./flip.js";

const RING = "[data-history-selected]";
const GHOST = "data-history-ghost";
const isHead = (el: Element): boolean =>
  el.tagName === "H3" || el.hasAttribute("data-inspector-head");

export function inspectorSource(root: HTMLElement, card: Box): Box | null {
  const from = root.querySelector(RING);
  if (!from || !card.w || !card.h) return null;
  const b = boxOf(from);
  const graph = (from.closest("svg") ?? root).getBoundingClientRect();
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  if (cx < graph.left || cx > graph.right || cy < graph.top || cy > graph.bottom) return null;
  const h = Math.min(Math.max(b.h, 16), 36);
  const w = h * (card.w / card.h);
  return { x: cx - w / 2, y: cy - h / 2, w, h, radius: h / 2 };
}

export function dropGhosts(root: HTMLElement): void {
  for (const g of root.querySelectorAll(`[${GHOST}]`)) g.remove();
}

export function growInspector(root: HTMLElement, el: HTMLElement): void {
  dropGhosts(root);
  for (const c of el.children) cancelMotion(c);
  cancelMotion(el);
  const src = inspectorSource(root, boxOf(el));
  if (reducedMotion() || !src) {
    fade(el, "in", { duration: FADE_MS, rise: src ? 0 : 6 });
    return;
  }
  const ms = motionMs("panel");
  morph(el, src, {
    duration: ms,
    scale: "box",
    radius: [src.radius ?? 0, boxOf(el).radius ?? 0],
  });
  for (const c of el.children) {
    if (!isHead(c) && c instanceof HTMLElement) {
      fade(c, "in", { duration: Math.round(ms * 0.5), delay: Math.round(ms * 0.5) });
    }
  }
}

export function swapInspector(el: HTMLElement): void {
  for (const c of el.children) {
    if (c instanceof HTMLElement) refresh(c);
  }
}

export function shrinkInspector(root: HTMLElement, el: HTMLElement | null): void {
  dropGhosts(root);
  if (!el?.parentElement || typeof el.animate !== "function") return;
  const visual = boxOf(el);
  for (const c of el.children) cancelMotion(c);
  cancelMotion(el);
  const rest = boxOf(el);
  if (!rest.w || !rest.h) return;
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.setAttribute(GHOST, "");
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.pointerEvents = "none";
  el.after(ghost);
  ghost.scrollTop = el.scrollTop;
  const r = rest.radius ?? 0;
  const frame = (b: Box, radius: number): Keyframe => {
    const sx = b.w / rest.w;
    const sy = b.h / rest.h;
    return {
      transform: `translate(${b.x - rest.x}px, ${b.y - rest.y}px) scale(${sx}, ${sy})`,
      transformOrigin: "0 0",
      borderRadius: `${radius / sx}px / ${radius / sy}px`,
    };
  };
  const start = frame(visual, r);
  const to = reducedMotion() ? null : inspectorSource(root, rest);
  const a = to
    ? ghost.animate(
        [
          { ...start, opacity: 1 },
          { opacity: 1, offset: 0.8 },
          { ...frame(to, to.radius ?? 0), opacity: 0 },
        ],
        {
          duration: Math.round((motionMs("panel") * 6) / 7),
          easing: EASE_OPEN,
          fill: "forwards",
        },
      )
    : ghost.animate(
        [
          { ...start, opacity: 1 },
          { ...start, opacity: 0 },
        ],
        { duration: FADE_MS, easing: EASE_MOVE, fill: "forwards" },
      );
  const done = () => ghost.remove();
  a.addEventListener("finish", done);
  a.addEventListener("cancel", done);
}
