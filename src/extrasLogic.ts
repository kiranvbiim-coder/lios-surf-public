// What an extension's own interface requests (status, widgets, title) and a side question (`/btw`) add to the window. Pure: the page keeps
// this state and draws it (Extras.tsx). The host has masked every word already.
import type { BtwView, UiEvent } from "./ipc";

export interface Widget { lines: string[]; placement: "aboveEditor" | "belowEditor" }
export interface OpenUrl { url: string; instructions: string | null }
/** What the engine is busy with now, in place of what the AI is doing: a retry (until `until`), making room, a review it waits for. */
export interface WorkingRow { key: string; text: string; reason?: string; since: number; until?: number }
export interface Extras {
  /** The newest is the one shown. */
  working: WorkingRow[];
  /** Footer statuses by key, in the order they first appeared. */
  status: [string, string][];
  /** The next message, suggested (F08b); "" when there is none. */
  next?: string;
  /** A known tool being fetched (F16), or just arrived. */
  tool?: { what?: "video" | "browser" } & ({ got: number; total: number } | { here: true }) | null;
  widgets: Record<string, Widget>;
  title: string | null;
  btw: BtwView[];
  /** Whether the person closed the side-question panel since the last change. */
  btwShown: boolean;
  openUrl: OpenUrl | null;
  /** How often the engine's list of slash commands has changed. */
  commands: number;
}

export const NO_EXTRAS: Extras = { working: [], status: [], widgets: {}, title: null, btw: [], btwShown: false, openUrl: null, commands: 0 };

/** A side question's last turn: the latest follow-up, else the first. */
export function lastTurn(t: BtwView) { return t.followUps.length ? t.followUps[t.followUps.length - 1] : t; }

/** The state after `event`, or `null` when the event is not one of these (the caller handles it). */
export function applyExtra(state: Extras, event: UiEvent, now = Date.now()): Extras | null {
  switch (event.kind) {
    case "working": {
      const working = state.working.filter((w) => w.key !== event.key);
      if (event.text) working.push({ key: event.key, text: event.text, reason: event.reason, since: now, until: event.waitMs === undefined ? undefined : now + event.waitMs });
      return { ...state, working };
    }
    case "status": {
      if (event.key === "lios-suggest") {
        try { const words = String((JSON.parse(event.text ?? "{}") as { text?: unknown }).text ?? "");
          // A command is never suggested: what a page said must not put one a key press away.
          return { ...state, next: /^\s*[/!$#]/.test(words) ? "" : words }; } catch { return { ...state, next: "" }; }
      }
      if (event.key === "lios-tool") {
        try { return { ...state, tool: event.text ? JSON.parse(event.text) as Extras["tool"] : null }; } catch { return { ...state, tool: null }; }
      }
      const rest = state.status.filter(([k]) => k !== event.key);
      if (!event.text) return { ...state, status: rest };
      const at = state.status.findIndex(([k]) => k === event.key);
      return { ...state, status: at < 0 ? [...rest, [event.key, event.text]] : state.status.map((s) => (s[0] === event.key ? [event.key, event.text!] : s)) };
    }
    case "widget": {
      const widgets = { ...state.widgets };
      if (!event.lines || event.lines.length === 0) delete widgets[event.key];
      else widgets[event.key] = { lines: event.lines, placement: event.placement === "belowEditor" ? "belowEditor" : "aboveEditor" };
      return { ...state, widgets };
    }
    case "commandsChanged":
      return { ...state, commands: state.commands + 1 };
    case "title":
      return { ...state, title: event.text || null };
    case "openUrl":
      return { ...state, openUrl: { url: event.url, instructions: event.instructions } };
    case "btw": {
      const at = state.btw.findIndex((b) => b.id === event.record.id);
      const btw = at < 0 ? [...state.btw, event.record] : state.btw.map((b, i) => (i === at ? event.record : b));
      return { ...state, btw, btwShown: true };
    }
    case "btwDelta":
      return {
        ...state,
        btwShown: true,
        btw: state.btw.map((b) => {
          if (b.id !== event.recordId) return b;
          if (b.followUps.length) { const f = [...b.followUps]; f[f.length - 1] = { ...f[f.length - 1], answer: f[f.length - 1].answer + event.text }; return { ...b, followUps: f }; }
          return { ...b, answer: b.answer + event.text };
        }),
      };
    default:
      return null;
  }
}

/** The line in the chat for a retry, a model switch, a compaction or an extension's notice. */
export function noteTone(tone: string): "info" | "warning" | "error" { return tone === "warning" || tone === "error" ? tone : "info"; }

/** What `!` and `$` at the start of a message mean (the shortcuts of omp's own message box): `!` and `$` run and share the result with the
 *  AI, `!!` and `$$` run and keep it from the AI. `$` is a Python snippet. */
export interface ShellShortcut { kind: "bash" | "python"; hidden: boolean; code: string }
export function shellShortcut(text: string): ShellShortcut | null {
  // `!` may be followed straight by the command; `$` needs a space, so "$100 is the price" stays a message.
  const m = /^(?:(!!?)\s*|(\$\$?)\s+)(\S[\s\S]*)$/.exec(text.trim());
  if (!m) return null;
  const mark = m[1] ?? m[2];
  return { kind: mark[0] === "!" ? "bash" : "python", hidden: mark.length === 2, code: m[3].trim() };
}

/** The command the engine's user-bash runs for a shortcut: a shell line as it is; a Python snippet as this one text, which the engine's add-on
 *  (`python-session.js`) knows by every letter and runs in the chat's own Python, so what one line makes is there in the next. */
export function shellLine(s: ShellShortcut): string {
  return s.kind === "bash" ? s.code : `python3 - <<'LIOS_PY'\n${s.code}\nLIOS_PY`;
}

/** The compact word for the time a command took. */
export function took(ms: number): string { return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`; }
