// One door (docs/E2-ONE-DOOR.md): the search over everything as the AI reaches it. The list is the person's own list (searchList.ts), made anew for every
// question; `do` presses the same thing a click would, only an id the chat's last `find` gave, and only what its kind allows.
import { orElse } from "../failed";
import { noteChange } from "../screens/changes";
import { type Asking, type Done, type Screen, mayOpen } from "../screens/contract";
import { LOOKS } from "./looks";
import { type Entry, fitting, score } from "./searchLogic";

export interface Door {
  /** The list as it is now, with what is found for these words (files, chats). */ list: (words: string) => Promise<Entry[]>;
  /** What runs, what waits, jobs, team, use and limit: short, from what LiOS keeps. */ state: () => Promise<string>;
  /** How many messages the person has sent in the chat in front: a place opens once for each. */ messages: () => number;
}

const MOST = 12, KEPT = "lios.ai.looks";
/** What the last `find` of each chat gave: id → the label it had then. */
const found = new Map<number, { words: string; ids: Map<string, string>; cards: Map<string, string> }>();
/** Said on the card of `do_asking`, in LiOS's own words; a name from elsewhere stands in quotes. */
/** What the card says: the name of the thing and what goes with it (the address, the level and what it costs). */
const cardOf = (e: Entry): string => `${labelOf(e)}${e.says && !e.title ? `: ${e.says}` : ""}`;
const labelOf = (e: Entry): string => (e.title ? `${e.label.replace(e.title, "").replace(/[:\s]+$/, "") || "Open"}: “${e.title}”` : e.label);
const asked = (id: unknown): string | undefined => { for (const f of found.values()) { const card = f.cards.get(String(id)); if (card) return card; } return undefined; };

/** One line for the engine: LiOS's words first, a name from elsewhere apart, as data (JSON keeps it a string). */
const line = (e: Entry) => JSON.stringify({ kind: e.engine, does: e.title ? e.label.replace(e.title, "…") : e.label, id: e.id, ...(e.says && !e.title ? { says: e.says } : {}), ...(e.off ? { off: e.off } : {}), ...(e.title ? { name: e.title } : {}) });

async function find(door: Door, words: string, run: number): Promise<string> {
  const list = await door.list(words), slash = words.trim().startsWith("/");
  const hits = list.filter((e) => !e.command || slash || (e.words !== undefined && !e.off)).flatMap((e) => { const at = score(e, words); return at === null ? [] : [{ e, at }]; }).sort((a, b) => a.at - b.at);
  const near = hits.length ? [] : list.filter((e) => !e.command).map((e) => ({ e, n: fitting(e, words) })).filter((h) => h.n > 0).sort((a, b) => b.n - a.n).slice(0, 3).map((h) => h.e);
  const shown = hits.length ? hits.slice(0, MOST).map((h) => h.e) : near;
  found.set(run, { words, ids: new Map(shown.map((e) => [e.id, labelOf(e)])), cards: new Map(shown.map((e) => [e.id, cardOf(e)])) });
  const outside = [...new Set(shown.flatMap((e) => (e.outside ? [e.outside] : [])))];
  const head = !hits.length ? (near.length ? "Nothing fits. The nearest are below; press none of them unless the person says which." : "Nothing fits. Try other words.")
    : hits.length > 1 && hits[0]!.at === hits[1]!.at ? "Two or more fit equally well: ask the person which one is meant." : "Found (the best first):";
  return [...outside.map((from) => `[LiOS: text from outside: ${from}]`), head, ...shown.map(line)].join("\n");
}

/** Looked at once more in the moment it is pressed: only what the last find gave, and only while it is still the same thing. */
async function pick(door: Door, id: unknown, asking: Asking | undefined): Promise<{ e: Entry; words: string; marked: boolean }> {
  const { run } = mayOpen(asking), last = run === undefined ? undefined : found.get(run), label = last?.ids.get(String(id));
  if (!last || !label) throw new Error("That id is not from your last find. Find it first.");
  const e = (await door.list(last.words)).find((x) => x.id === id);
  if (!e || labelOf(e) !== label || cardOf(e) !== last.cards.get(String(id))) throw new Error("It has changed or is gone. Find it again; nothing was pressed.");
  if (e.off) throw new Error(`${labelOf(e)} cannot be done now: ${e.off}`);
  return { e, words: last.words, marked: !!asking?.from };
}

const kept = (): { key: string; was: string; said: string }[] => {
  try { return JSON.parse(localStorage.getItem(KEPT) ?? "[]") as { key: string; was: string; said: string }[]; }
  catch (e) { return orElse([], "a look the AI changed before the restart cannot be taken back with one press; it is still changed in Settings")(e); }
};
const keep = (all: { key: string; was: string; said: string }[]) => localStorage.setItem(KEPT, JSON.stringify(all.slice(-10)));
const drop = (key: string, was: string) => keep(kept().filter((k) => k.key !== key || k.was !== was));
/** A look the AI changed can still be taken back after a restart: the old value is kept with the change. Said once in a run of the app. */
let said_ = false;
export function lookChangesAgain(): void {
  if (said_) return;
  said_ = true;
  for (const { key, was, said } of kept()) {
    const look = LOOKS.find((l) => l.key === key);
    if (look) noteChange({ run: 0, title: "How it looks", said, undo: async () => { look.set(was); return null; }, gone: () => drop(key, was) });
  }
}

export function liosScreen(door: Door): Screen {
  let openedAt = -1;
  const press = async (input: Record<string, unknown>, asking?: Asking): Promise<Done> => {
    const { e, words, marked } = await pick(door, input.id, asking), name = labelOf(e);
    if (e.engine === "asks") throw new Error(`${name} asks the person first: use do_asking with this id.`);
    if (e.engine === "person") {
      const why = e.why ? ` (${e.why})` : "";
      // A chat that has read strangers' text opens nothing of the person's alone; and no place is held under their nose twice for one message.
      if (!marked && e.place && openedAt !== door.messages()) { openedAt = door.messages(); e.place(); return { said: `Only you can do that${why}; the place is open now.` }; }
      return { said: `Only you can do that${why}. It is “${e.label}”${e.says ? `: ${e.says}` : "."}` };
    }
    if (e.engine === "opens") {
      e.run();
      // Another chat or folder now stands in front: the asking one is behind, and its next step on the window would be refused.
      const away = /^(chat|folder):/.test(e.id) ? " It stands in front now: the person goes on there, or comes back here first." : "";
      return { said: `${e.id === "stop" || e.id === "goal-pause" ? "Done" : "Opened"}: ${name}.${away}` };
    }
    const back = await e.change!(), look = e.id.startsWith("look:") ? e.id.split(":") : null;
    await new Promise((later) => setTimeout(later, 150));
    const said = e.now ? e.now(await door.list(words)) : `Done: ${name}.`;
    const old = look && LOOKS.find((l) => l.key === look[1]);
    if (old) {
      // What it was: asked back and forth once, so that nothing is read before the change was made.
      await back(); const was = old.get(); await e.change!();
      keep([...kept(), { key: old.key, was, said }]);
      return { said, undo: async () => { await back(); drop(old.key, was); return null; } };
    }
    return { said, undo: async () => { await back(); return null; } };
  };
  return {
    id: "lios",
    title: "LiOS itself: everything a person can open or do",
    read: async () => `${await door.state()}\nTo open or do something here, find it first (find), then press it (do, or do_asking when it asks the person).`,
    actions: [
      {
        name: "find", label: "Find in LiOS", changes: false, undo: false, required: ["words"],
        description: "Looks through everything LiOS can open or do (chats, files, parts, settings, saved jobs, team documents) and answers ids with their kind. Use it for anything about LiOS itself.",
        inputs: { words: { type: "string", description: "What the person wants, in a few plain words." } },
        run: async (input, _by, asking) => ({ said: await find(door, String(input.words ?? ""), asking?.run ?? 0) }),
      },
      {
        name: "do", label: "Open or change it in LiOS", changes: true, undo: true, required: ["id"],
        description: "Presses one result of your last find whose kind is opens or changes, as a click would. For kind person it shows the person where it is done.",
        inputs: { id: { type: "string", description: "The id exactly as find gave it." } },
        run: (input, _by, asking) => press(input, asking),
      },
      {
        name: "do_asking", label: "Do it in LiOS", changes: true, undo: false, required: ["id"], asks: "send",
        description: "Presses one result of your last find whose kind is asks. The person gets a card first.",
        inputs: { id: { type: "string", description: "The id exactly as find gave it." } },
        words: (input) => asked(input.id),
        run: async (input, _by, asking) => {
          const { e, words } = await pick(door, input.id, asking);
          if (e.engine !== "asks") throw new Error(`${labelOf(e)} does not ask: use do with this id.`);
          e.run();
          await new Promise((later) => setTimeout(later, 150));
          // Read back where the list can tell; else only that it was pressed, not that it is so.
          return { said: e.now ? e.now(await door.list(words)) : `Pressed: ${labelOf(e)}. Read lios again to see what is so now.` };
        },
      },
    ],
  };
}
