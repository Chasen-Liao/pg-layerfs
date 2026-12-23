import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { EASE_OPEN, FADE_MS, SWAP_FROM, motionMs, reducedMotion } from "./flip.js";

export interface TabItem {
  key: string;
  label: string;
  count?: number | string | null;
  tone?: "warning" | "danger" | "idle" | "ongoing";
}

interface Span {
  x: number;
  w: number;
}

function frame(s: Span, base: Span, offset?: number): Keyframe {
  const sx = base.w > 0 ? s.w / base.w : 1;
  return {
    transform: `translateX(${s.x - base.x}px) scaleX(${sx})`,
    borderRadius: `${1 / sx}px / 1px`,
    ...(offset === undefined ? {} : { offset }),
  };
}

function indicatorFrames(from: Span, to: Span): Keyframe[] {
  const dx = to.x - from.x;
  const dir = Math.sign(dx) || 1;
  const avg = (from.w + to.w) / 2;
  const extra = 0.15 * avg * Math.min(1, Math.abs(dx) / Math.max(avg, 1));
  const left = (from.x + to.x) / 2;
  const right = (from.x + from.w + to.x + to.w) / 2;
  const lead = 0.6 * extra;
  const trail = 0.4 * extra;
  const l = dir > 0 ? left - trail : left - lead;
  const r = dir > 0 ? right + lead : right + trail;
  return [frame(from, to), frame({ x: l, w: r - l }, to, 0.45), frame(to, to)];
}

let lastMove: { dir: 1 | -1; at: number; ms: number } | null = null;

export function useTabEnter(ref: RefObject<HTMLElement | null>, key: string): void {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const el = ref.current;
    const move = lastMove;
    if (!el || !move || performance.now() - move.at > 600 || typeof el.animate !== "function") {
      return;
    }
    const still = reducedMotion();
    el.animate(
      still
        ? [{ opacity: SWAP_FROM }, { opacity: 1 }]
        : [
            { opacity: SWAP_FROM, transform: `translateX(${8 * move.dir}px)` },
            { opacity: 1, transform: "none" },
          ],
      {
        duration: still ? FADE_MS : move.ms,
        easing: still ? "linear" : EASE_OPEN,
        fill: "backwards",
      },
    );
  }, [key]);
}

export function TabBar({
  tabs,
  active,
  onSelect,
  label,
  actions,
}: {
  tabs: readonly TabItem[];
  active: string;
  onSelect: (key: string) => void;
  label: string;
  actions?: ReactNode;
}): ReactNode {
  const scroll = useRef<HTMLDivElement | null>(null);
  const mark = useRef<HTMLSpanElement | null>(null);
  const rest = useRef<{ key: string; span: Span } | null>(null);
  const animRef = useRef<Animation | null>(null);
  const picked = useRef({ at: 0, key: false });

  const spanOf = useCallback((key: string): Span | null => {
    const bar = scroll.current;
    const el = bar?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (!bar || !el) return null;
    const a = el.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    const inset = 8;
    const x = a.left - b.left + bar.scrollLeft + inset;
    const w = Math.max(8, a.width - inset * 2);
    return { x, w };
  }, []);

  const placeMark = useCallback((span: Span) => {
    const el = mark.current;
    if (!el) return;
    el.style.left = `${span.x}px`;
    el.style.width = `${span.w}px`;
  }, []);

  const pick = (key: string, keyboard = false) => {
    if (key !== active) {
      picked.current = { at: performance.now(), key: keyboard };
      const oldIdx = tabs.findIndex((t) => t.key === active);
      const newIdx = tabs.findIndex((t) => t.key === key);
      if (oldIdx >= 0 && newIdx >= 0) {
        lastMove = {
          dir: newIdx > oldIdx ? 1 : -1,
          at: performance.now(),
          ms: motionMs("tab", keyboard),
        };
      }
    }
    onSelect(key);
  };

  useLayoutEffect(() => {
    const to = spanOf(active);
    const el = mark.current;
    if (!to || !el) return;
    const prev = rest.current;
    const userMoved =
      prev &&
      prev.key !== active &&
      performance.now() - picked.current.at < 450 &&
      !reducedMotion() &&
      typeof el.animate === "function";
    animRef.current?.cancel();
    placeMark(to);
    if (userMoved && prev) {
      const anim = el.animate(indicatorFrames(prev.span, to), {
        duration: motionMs("tab", picked.current.key),
        easing: EASE_OPEN,
      });
      animRef.current = anim;
      anim.addEventListener("finish", () => {
        if (animRef.current === anim) animRef.current = null;
      });
    }
    rest.current = { key: active, span: to };
  }, [active, tabs.length, spanOf, placeMark]);

  useEffect(() => {
    const sync = () => {
      const to = spanOf(active);
      if (to) {
        placeMark(to);
        rest.current = { key: active, span: to };
      }
    };
    window.addEventListener("resize", sync);
    const bar = scroll.current;
    const ro = typeof ResizeObserver === "function" && bar ? new ResizeObserver(sync) : null;
    if (ro && bar) ro.observe(bar);
    return () => {
      window.removeEventListener("resize", sync);
      ro?.disconnect();
    };
  }, [active, spanOf, placeMark]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const idx = tabs.findIndex((t) => t.key === active);
    if (idx < 0) return;
    let next = -1;
    if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tabs.length - 1;
    if (next >= 0) {
      e.preventDefault();
      pick(tabs[next]!.key, true);
      scroll.current
        ?.querySelector<HTMLElement>(`[data-key="${CSS.escape(tabs[next]!.key)}"]`)
        ?.focus();
    }
  };

  return (
    <div className="lf-tabbar">
      <div className="lf-tabbar-scroll" ref={scroll}>
        <div className="lf-tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
          {tabs.map((tab) => {
            const isActive = tab.key === active;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                data-key={tab.key}
                data-active={isActive ? "" : undefined}
                aria-selected={isActive}
                tabIndex={isActive ? 0 : -1}
                className="lf-tab"
                onClick={() => pick(tab.key, false)}
              >
                <span className="lf-tab-label" data-text={tab.label}>
                  <span>{tab.label}</span>
                </span>
                {tab.count !== undefined && tab.count !== null && (
                  <span className="lf-tab-count">{tab.count}</span>
                )}
                {tab.tone && <span className={`lf-dot lf-dot-${tab.tone}`} />}
              </button>
            );
          })}
        </div>
        <span ref={mark} className="lf-tab-indicator" aria-hidden="true" />
      </div>
      {actions ? <div className="lf-tabbar-actions">{actions}</div> : null}
    </div>
  );
}
