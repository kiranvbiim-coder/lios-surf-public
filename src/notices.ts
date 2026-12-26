// Notices of the computer (F06): a chat needs the person, is finished, or failed, while the window is not in front. One per chat until it is looked at;
// nothing of a message or a file is in them, only the kind and the chat's name. No React. The host shows them (src-tauri/src/notices.rs).

export type Kind = "asks" | "done" | "failed";
export const GROUP = "group-surf";

/** One chat as it stands now. */
export interface Look {
  /** The chat's number in the engine: also the name of its notice. */ sessionId: string;
  projectId: string | null;
  /** The name the chat was given, never its first words; empty while it has none. */ name: string;
  working: boolean;
  /** Its turn was begun by the person (or a timed job of theirs), not by another chat. */ own: boolean;
  /** It goes round by /loop. */ looping: boolean;
  asks: number;
  /** How its last turn ended. */ outcome: "done" | "failed" | "stopped";
  /** It stands in a tab of Group Surf. */ tab: boolean;
}
interface Seen {
  busy: boolean; own: boolean; asks: number; tab: boolean; said?: Kind;
  /** A /loop goes round in it, or did and its end is not told yet. */ looped: boolean;
  /** A question came while the window was in front on something else: said when the window is left. */ waits: boolean;
}
export interface State {
  chats: ReadonlyMap<string, Seen>;
  /** What Group Surf will say when its last working tab is done; `said`: it has said it and was not looked at. */
  group: { owed: { kind: Kind; name: string } | null; said: boolean };
}
export const NOTHING: State = { chats: new Map(), group: { owed: null, said: false } };
export interface Show { key: string; text: string }

const WORDS: Record<Kind, string> = { asks: "Needs you", done: "Finished", failed: "Failed" };
/** The name cut to 40 characters; a chat without one is "New chat". `named` off: no name at all. */
export const textOf = (kind: Kind, name: string, named = true): string => {
  if (!named) return `${WORDS[kind]}: a chat`;
  const letters = [...(name.replace(/\s+/g, " ").trim() || "New chat")];
  return `${WORDS[kind]}: ${letters.length > 40 ? `${letters.slice(0, 39).join("")}…` : letters.join("")}`;
};

/** What to show and what to take away, from how the chats stand now. `front`: the window is in front; `shown`: the chat on the screen; `surf`: Group Surf is on
 *  the screen. `on`: the person wants notices; `named`: with the chat's name in them. */
export function step(was: State, looks: readonly Look[], { front, shown, surf, on = true, named = true }: { front: boolean; shown: string | null; surf: boolean; on?: boolean; named?: boolean }): { state: State; show: Show[]; clear: string[] } {
  const chats = new Map<string, Seen>(), show: Show[] = [], clear: string[] = [];
  let { owed, said: groupSaid } = was.group;
  if ((!on || (front && surf)) && groupSaid) { clear.push(GROUP); groupSaid = false; }
  // Between two rounds of a loop its tab is still at work.
  const tabsWorked = [...was.chats.values()].some((c) => c.tab && (c.busy || c.looped));
  for (const look of looks) {
    const before = was.chats.get(look.sessionId);
    // A question holds its turn open: the chat is not done while one waits.
    const busy = look.working || look.asks > 0;
    const own = before?.busy ? before.own || look.own : look.own;
    let said = before?.said;
    const say = (kind: Kind) => {
      // One per chat until looked at; only a question may take the place of an older word.
      if (!on || front || said === "asks" || (said && kind !== "asks")) return;
      said = kind;
      show.push({ key: look.sessionId, text: textOf(kind, look.name, named) });
    };
    const looksAt = front && look.sessionId === shown;
    if (said && (!on || looksAt)) { clear.push(look.sessionId); said = undefined; }
    if (said === "asks" && look.asks === 0) { clear.push(look.sessionId); said = undefined; }
    const more = look.asks > (before?.asks ?? 0);
    let waits = !looksAt && look.asks > 0 && ((before?.waits ?? false) || (front && more));
    if (more) say("asks");
    else if (waits && !front) say("asks");
    if (!front) waits = false;
    // A loop is the person's own. Its rounds say nothing; its end by itself is "finished" once. A round stopped by them says nothing.
    const roundEnd = !!before?.busy && !busy;
    let looped = (before?.looped ?? false) || look.looping;
    const over = looped && !look.looping && !busy;
    const kind: Kind | null = roundEnd && look.outcome === "failed" ? "failed"
      : look.outcome === "done" && (over || (roundEnd && own && !looped)) ? "done" : null;
    if (over) looped = false;
    if (kind && !look.tab) say(kind);
    else if (kind && owed?.kind !== "failed") owed = { kind, name: look.name };
    chats.set(look.sessionId, { busy, own, asks: look.asks, tab: look.tab, said, looped, waits });
  }
  // A chat that is gone: its question went with it; word of its end stays until it is looked at.
  for (const [sessionId, before] of was.chats) {
    if (chats.has(sessionId)) continue;
    if (before.said === "asks" || (before.said && (!on || (front && sessionId === shown)))) clear.push(sessionId);
    else if (before.said) chats.set(sessionId, { ...before, busy: false, asks: 0, looped: false, waits: false });
  }
  if (tabsWorked && !looks.some((l) => l.tab && (l.working || l.asks > 0 || l.looping))) {
    if (owed && on && !front && !groupSaid) { show.push({ key: GROUP, text: owed.kind === "failed" ? textOf("failed", owed.name, named) : "Finished: Group Surf" }); groupSaid = true; }
    owed = null;
  }
  return { state: { chats, group: { owed, said: groupSaid } }, show, clear };
}
