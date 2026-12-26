import { Icon } from "./icons";
import { type KeyboardEvent, type PointerEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

const KEY = "lios.layout.v1";
export const LIMITS = { left: [180, 480], right: [220, 720], center: 360, rail: 34, divider: 6 } as const;
const DEFAULTS = { left: 260, right: 340, leftOpen: true, rightOpen: false };

export interface Layout { left: number; right: number; leftOpen: boolean; rightOpen: boolean }

const clamp = (n: number, [lo, hi]: readonly [number, number] | readonly number[]) => Math.min(Math.max(n, lo), hi);

export function loadLayout(): Layout {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (raw && typeof raw === "object") {
      return {
        left: clamp(Number(raw.left) || DEFAULTS.left, LIMITS.left),
        right: clamp(Number(raw.right) || DEFAULTS.right, LIMITS.right),
        leftOpen: raw.leftOpen !== false,
        // Kept under its own name: the older `rightOpen` was also set by the app itself, so it does not say what the person wants.
        rightOpen: raw.filesOpen === true,
      };
    }
  } catch { /* a damaged value falls back to the defaults */ }
  return { ...DEFAULTS };
}

/** Which side panes have room. When both are wanted and the window is too narrow for them and the chat, the one not used last folds; what the person chose is kept. */
export function panesShown(l: Layout, width: number, front: "left" | "right"): { left: boolean; right: boolean } {
  const tight = l.leftOpen && l.rightOpen && width < LIMITS.left[0] + LIMITS.right[0] + LIMITS.center + 2 * LIMITS.divider;
  return { left: l.leftOpen && !(tight && front === "right"), right: l.rightOpen && !(tight && front === "left") };
}

/** Pane sizes and visibility, remembered between launches. The right pane is closed until the person opens it; nothing else opens it. */
export function useLayout() {
  const [layout, setLayout] = useState<Layout>(loadLayout);
  const [focus, setFocus] = useState(false);
  const before = useRef<Layout | null>(null);

  useEffect(() => { try { localStorage.setItem(KEY, JSON.stringify({ left: layout.left, right: layout.right, leftOpen: layout.leftOpen, filesOpen: layout.rightOpen })); } catch { /* storage may be unavailable */ } }, [layout]);

  const set = useCallback((patch: Partial<Layout>) => setLayout((l) => ({ ...l, ...patch })), []);
  const width = useWindowWidth();
  const [front, setFront] = useState<"left" | "right">("left");
  const shown = panesShown(layout, width, front);
  const openRight = useCallback(() => { setFocus(false); setFront("right"); set({ rightOpen: true }); }, [set]);
  const toggleLeft = useCallback(() => { setFocus(false); setFront("left"); set({ leftOpen: !shown.left }); }, [set, shown.left]);
  const toggleRight = useCallback(() => { if (shown.right) { setFocus(false); set({ rightOpen: false }); } else openRight(); }, [set, openRight, shown.right]);
  /** Hides both side panes (or brings them back as they were). */
  const toggleFocus = useCallback(() => {
    setLayout((l) => {
      if (!focus) { before.current = l; return { ...l, leftOpen: false, rightOpen: false }; }
      const back = before.current ?? DEFAULTS;
      return { ...l, leftOpen: back.leftOpen, rightOpen: back.rightOpen };
    });
    setFocus((f) => !f);
  }, [focus]);
  const reset = useCallback((side: "left" | "right") => set({ [side]: DEFAULTS[side] } as Partial<Layout>), [set]);

  return { layout, shown, width, focus, set, openRight, toggleLeft, toggleRight, toggleFocus, reset };
}

function Divider({ side, value, onChange, onReset, max }: { side: "left" | "right"; value: number; onChange: (v: number) => void; onReset: () => void; max: number }) {
  const lim = LIMITS[side];
  const hi = Math.min(lim[1], max);
  const start = useRef<{ x: number; v: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => { e.currentTarget.setPointerCapture(e.pointerId); start.current = { x: e.clientX, v: value }; };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (!start.current) return;
    const delta = e.clientX - start.current.x;
    onChange(clamp(start.current.v + (side === "left" ? delta : -delta), [lim[0], hi]));
  };
  const up = () => { start.current = null; };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10;
    const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!dir) return;
    e.preventDefault();
    onChange(clamp(value + (side === "left" ? dir : -dir) * step, [lim[0], hi]));
  };
  return (
    <div className="divider" role="separator" aria-orientation="vertical" aria-label={`Resize ${side} pane`} aria-valuenow={value}
      aria-valuemin={lim[0]} aria-valuemax={hi} tabIndex={0} title="Drag to resize, double-click to reset"
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={onReset} onKeyDown={key} />
  );
}

function Rail({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <div className="rail left">
      <button className="rail-button" onClick={onOpen} aria-label={`Show ${label}`} title={`Show ${label}`}><Icon name="panelLeft" size={16} /></button>
      <span className="rail-label">{label}</span>
    </div>
  );
}

/** Three panes: both sides resize and collapse, the middle takes whatever is left. */
export function Shell({ api, left, center, right }: {
  api: ReturnType<typeof useLayout>; left: ReactNode; center: ReactNode; right: ReactNode;
}) {
  const { width } = api;
  const l = { ...api.layout, leftOpen: api.shown.left, rightOpen: api.shown.right };
  // The middle never shrinks below its minimum: a side pane that would squeeze it gives way first.
  const room = (other: number) => Math.max(0, width - LIMITS.center - other - 2 * LIMITS.divider);
  const leftW = l.leftOpen ? Math.min(l.left, Math.max(LIMITS.left[0], room(l.rightOpen ? l.right : 0))) : LIMITS.rail;
  const rightW = l.rightOpen ? Math.min(l.right, Math.max(LIMITS.right[0], room(leftW))) : 0;
  const columns = useMemo(
    () => `${leftW}px ${l.leftOpen ? LIMITS.divider : 0}px minmax(0, 1fr)${l.rightOpen ? ` ${LIMITS.divider}px ${rightW}px` : ""}`,
    [leftW, rightW, l.leftOpen, l.rightOpen],
  );
  return (
    <div className="app" style={{ gridTemplateColumns: columns }} data-focus={api.focus || undefined}>
      {l.leftOpen ? left : <Rail label="Projects" onOpen={api.toggleLeft} />}
      {l.leftOpen ? <Divider side="left" value={l.left} max={room(l.rightOpen ? l.right : 0)} onChange={(v) => api.set({ left: v })} onReset={() => api.reset("left")} /> : <span />}
      {center}
      {l.rightOpen ? <Divider side="right" value={l.right} max={room(leftW)} onChange={(v) => api.set({ right: v })} onReset={() => api.reset("right")} /> : null}
      {l.rightOpen ? right : null}
    </div>
  );
}

/** Keyboard: Cmd/Ctrl+B left pane, Cmd/Ctrl+Alt+B right pane, Cmd/Ctrl+Shift+F focus. */
export function useShortcuts(api: ReturnType<typeof useLayout>) {
  useEffect(() => {
    const on = (e: globalThis.KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const k = e.key.toLowerCase();
      if (k === "b" && !e.shiftKey) { e.preventDefault(); if (e.altKey) api.toggleRight(); else api.toggleLeft(); }
      else if (k === "f" && e.shiftKey) { e.preventDefault(); api.toggleFocus(); }
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, [api]);
}

function useWindowWidth() {
  const [w, setW] = useState(() => window.innerWidth);
  useEffect(() => { const on = () => setW(window.innerWidth); window.addEventListener("resize", on); return () => window.removeEventListener("resize", on); }, []);
  return w;
}
