/**
 * Continuous FLIP motion engine ported faithfully from dsh-layerfs (`ui/flip.ts`).
 * Transforms and opacity only; reduced-motion aware and fully interruptible.
 */
export const EASE_OPEN = "cubic-bezier(0.32, 0.72, 0, 1)";
export const EASE_MOVE = "cubic-bezier(0.4, 0, 0.2, 1)";
export const FADE_MS = 150;
export const SWAP_FROM = 0.6;
const SWAP_MS = 120;

const TOUCH_QUERY = "(pointer: coarse), (max-width: 834px)";
const DURATIONS = {
  page: [380, 560],
  panel: [280, 420],
  tab: [280, 420],
  move: [220, 300],
} as const;

export type MotionKind = keyof typeof DURATIONS;

export const isTouchLayout = (): boolean =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(TOUCH_QUERY).matches;

let lastInput: "key" | "pointer" = "pointer";
let lastTarget: { el: Element; at: number } | null = null;

if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
  document.addEventListener(
    "pointerdown",
    (e) => {
      lastInput = "pointer";
      if (e.target instanceof Element) lastTarget = { el: e.target, at: performance.now() };
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      lastInput = "key";
      if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element) {
        lastTarget = { el: e.target, at: performance.now() };
      }
    },
    true,
  );
}

export const fromKeyboard = (): boolean => lastInput === "key";

export function lastActivated(maxAgeMs = 800): Element | null {
  if (!lastTarget || performance.now() - lastTarget.at > maxAgeMs || !lastTarget.el.isConnected) {
    return null;
  }
  return lastTarget.el;
}

export function motionMs(kind: MotionKind, keyboard = fromKeyboard()): number {
  const ms = DURATIONS[kind][isTouchLayout() ? 1 : 0];
  return Math.round(keyboard ? ms * 0.7 : ms);
}

export const reducedMotion = (): boolean =>
  (typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches) ||
  typeof Element === "undefined" ||
  !("animate" in Element.prototype);

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  radius?: number;
}

export function boxOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
  return { x: r.left, y: r.top, w: r.width, h: r.height, radius };
}

const running = new WeakMap<Element, Animation[]>();

function track(el: Element, a: Animation): Animation {
  const list = running.get(el) ?? [];
  list.push(a);
  running.set(el, list);
  const drop = () => {
    const l = running.get(el);
    if (l) running.set(el, l.filter((x) => x !== a));
  };
  a.addEventListener("finish", drop);
  a.addEventListener("cancel", drop);
  return a;
}

export function cancelMotion(el: Element): void {
  for (const a of running.get(el) ?? []) a.cancel();
}

export interface MorphOptions {
  kind?: MotionKind;
  duration?: number;
  easing?: string;
  delay?: number;
  scale?: "box" | "text" | "none";
  radius?: readonly [number, number];
  fromOpacity?: number;
}

export function morph(el: HTMLElement, from: Box, o: MorphOptions = {}): Animation | null {
  cancelMotion(el);
  if (reducedMotion()) return fade(el, "in", { duration: FADE_MS });
  const to = boxOf(el);
  if (!to.w || !to.h || !from.w || !from.h) return null;
  const mode = o.scale ?? "box";
  let sx = mode === "none" ? 1 : from.w / to.w;
  let sy = mode === "none" ? 1 : from.h / to.h;
  if (mode === "text") sx = sy;
  const dx = from.x - to.x;
  const dy = from.y - to.y;
  if (
    Math.abs(dx) < 0.5 &&
    Math.abs(dy) < 0.5 &&
    Math.abs(sx - 1) < 0.005 &&
    Math.abs(sy - 1) < 0.005
  ) {
    return null;
  }
  const first: Keyframe = {
    transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
    transformOrigin: "0 0",
  };
  const last: Keyframe = { transform: "none", transformOrigin: "0 0" };
  if (o.radius) {
    const [r0, r1] = o.radius;
    first.borderRadius = `${r0 / sx}px / ${r0 / sy}px`;
    last.borderRadius = `${r1}px`;
  }
  if (o.fromOpacity !== undefined) {
    first.opacity = o.fromOpacity;
    last.opacity = 1;
  }
  const a = el.animate([first, last], {
    duration: o.duration ?? motionMs(o.kind ?? "page"),
    easing: o.easing ?? EASE_OPEN,
    delay: o.delay ?? 0,
    fill: "backwards",
  });
  return track(el, a);
}

export interface FadeOptions {
  duration?: number;
  delay?: number;
  easing?: string;
  rise?: number;
  shift?: number;
  from?: number;
}

export function fade(el: HTMLElement, dir: "in" | "out", o: FadeOptions = {}): Animation | null {
  if (typeof el.animate !== "function") return null;
  const still = reducedMotion();
  const offset = still ? "none" : `translate(${o.shift ?? 0}px, ${o.rise ?? 0}px)`;
  const frames: Keyframe[] =
    dir === "in"
      ? [
          { opacity: o.from ?? 0, transform: offset },
          { opacity: 1, transform: "none" },
        ]
      : [{ opacity: 1 }, { opacity: 0 }];
  return track(
    el,
    el.animate(frames, {
      duration: o.duration ?? FADE_MS,
      delay: still ? 0 : o.delay ?? 0,
      easing: o.easing ?? EASE_MOVE,
      fill: dir === "in" ? "backwards" : "forwards",
    }),
  );
}

export function refresh(el: HTMLElement, o: Pick<FadeOptions, "shift" | "delay"> = {}): Animation | null {
  cancelMotion(el);
  return fade(el, "in", { from: SWAP_FROM, duration: SWAP_MS, ...o });
}
