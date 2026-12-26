import { leavePages } from "../newlook/leave";
import { useWish } from "./wish";
import { type KeyboardEvent as Key, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { brand } from "../brand";
import { quiet } from "../failed";
import { Icon } from "../icons";
import { type Preview, getUsageLimit, listCommands, listFiles, previewFile, searchAllSessions, searchFiles, searchInside, sessionStats, settingDefs } from "../ipc";
import { allCommands } from "../appCommands";
import { IconButton, Kbd } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { jobsNow } from "../jobs/store";
import { screens, showScreen } from "../screens/contract";
import { hushHeld, hushTyping } from "./hush";
import { liosScreen, lookChangesAgain } from "./liosScreen";
import { NOTHING_ASKED, type SearchAsked, type SearchFrom, searchList } from "./searchList";
import { type Entry, type Found, find, step } from "./searchLogic";
import "./search.css";
import { newLook } from "../newlook/look";

const MAC = typeof navigator === "undefined" || /Mac|iP(hone|ad)/.test(navigator.platform);
/** A pressed key as `Kbd` writes it, "mod+shift+f": a letter that Alt made another sign of ("∫") by its place. */
function combo(e: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "key" | "code">): string {
  const letter = e.altKey ? /^Key([A-Z])$/.exec(e.code)?.[1] : undefined;
  return [(MAC ? e.metaKey : e.ctrlKey) && "mod", MAC && e.ctrlKey && "ctrl", e.altKey && "alt", e.shiftKey && "shift", (letter ?? e.key).toLowerCase()].filter(Boolean).join("+");
}
/** Something else asks the person: a question in the chat, or one of the window itself. */
const asksNow = () => [...document.querySelectorAll("[role=alertdialog]")].some((el) => el.getClientRects().length > 0 && !el.closest("[inert]"));

/** The commands the engine said last. Without an open chat it says none; they are found all the same, with the reason why they cannot run now. */
let known: SearchAsked["commands"] = [];

/** What is asked of the host for the list: once when it is made, and for the words typed. Each part comes when it is there. */
function askAlways(projectId: string | null, ready: boolean, got: (part: Partial<SearchAsked>) => void): Promise<unknown> {
  got({ commands: allCommands(known) });
  return Promise.all([
    ready ? listCommands().then((c) => { known = c; got({ commands: allCommands(c) }); }, quiet("the commands known from before stand there")) : null,
    settingDefs().then((settings) => got({ settings }), quiet("the single settings are then found on their own page")),
    projectId ? listFiles(projectId, "").then((top) => got({ top }), quiet("the files are found by their names all the same")) : null,
  ]);
}
/** The files a sentence is about, the first five by name. */
const named = (what: string, files: string[] = []) => files.length ? `${what}: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}. ` : "";

function askFor(projectId: string | null, typed: string, got: (part: Partial<SearchAsked>) => void): Promise<unknown> {
  return Promise.all([
    searchAllSessions(typed).then((chats) => got({ chats }), quiet("the names of the chats are searched all the same")),
    projectId ? searchFiles(projectId, typed).then((files) => got({ files }), quiet("the other things are found all the same")) : null,
    projectId ? searchInside(projectId, typed).then(({ found: inside, all, locked = [], pictures = [] }) => got({ inside, partly: !all, locked, pictures }), quiet("the files are still found by their names")) : null,
  ]);
}

/** The list as the AI's door asks for it (liosScreen.ts): the same list, with everything that comes for these words. */
async function listFor(from: () => SearchFrom, words: string): Promise<Entry[]> {
  const { projectId, ready } = from(), typed = words.trim(), all: SearchAsked = { ...NOTHING_ASKED };
  const got = (part: Partial<SearchAsked>) => { Object.assign(all, part); };
  await Promise.all([askAlways(projectId, ready, got), typed.length < 2 || typed.startsWith("/") ? null : askFor(projectId, typed, got)]);
  return searchList(from(), all);
}

/** What runs, what waits, what is open, the jobs, the team, what this chat has cost and its limit: short, from what LiOS keeps. */
async function stateOf(from: SearchFrom): Promise<string> {
  const lines = [
    from.running ? "The AI is at work in a chat." : "No AI work runs.",
    asksNow() ? "A question waits for the person." : "No question waits.",
    from.waiting ? `${from.waiting} messages wait to be sent.` : "",
    `Open over the window: ${screens().filter((s) => s.id !== "lios" && s.id !== "home").map((s) => s.title).join(", ") || "nothing"}.`,
    `Saved jobs: ${jobsNow().slice(0, 8).map((j) => `${JSON.stringify(j.title)} ${j.lastRunAt ? `${j.lastFailed ? "failed" : "ran"} ${new Date(j.lastRunAt).toISOString().slice(0, 16)}` : "never ran"}`).join("; ") || "none"}.`,
    from.people === "on" ? "In a team." : "Not in a team.",
  ];
  if (from.projectId) try {
    const limit = await getUsageLimit(from.projectId, from.chatId), used = from.chatId ? await sessionStats() : null;
    lines.push(`This chat has cost ${typeof used?.cost === "number" ? `$${used.cost.toFixed(2)}` : "nothing counted yet"}; limit: ${limit.stopCents === null ? "no money limit" : `$${(limit.stopCents / 100).toFixed(2)}`}${limit.stopRequests === null ? "" : `, ${limit.stopRequests} requests`}.`);
  } catch (cause) { quiet("the limit is on its page")(cause); }
  return lines.filter(Boolean).join("\n");
}

/** The search over everything, opened with Cmd+K (Ctrl+K elsewhere). `asks`: a question stands in the chat. The search never lies over it and no key meant for the search answers it: it does not
 *  open then, and goes when one comes. */
export function SearchAll({ asks, from }: { asks: boolean; from: () => SearchFrom }) {
  const [open, setOpen] = useState(false), [note, setNote] = useState(0);
  useWish("search-all", () => { setNote(0); setOpen(true); });
  const now = useRef({ asks, open }), window_ = useRef(from);
  now.current = { asks, open };
  window_.current = from;
  // The same list, always open to the AI, also while the panel is shut.
  useEffect(() => {
    const give = () => window_.current();
    lookChangesAgain();
    return showScreen(liosScreen({ list: (words) => listFor(give, words), state: () => stateOf(give()), messages: () => give().messages ?? 0 }));
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || combo(e) !== "mod+k") return;
      e.preventDefault();
      if (now.current.open) return setOpen(false);
      if (now.current.asks || asksNow()) { hushTyping(); setNote((n) => n + 1); return; }
      if (document.getElementById("page")?.inert || document.querySelector(".modal-back")) return; // a sheet has the keyboard
      setNote(0); setOpen(true);
    };
    window.addEventListener("keydown", on);
    return () => window.removeEventListener("keydown", on);
  }, []);
  // In the same moment as the search goes: between two pictures the next letters would already land in the message box.
  useLayoutEffect(() => { if (asks && now.current.open) { setOpen(false); hushTyping(); } }, [asks]);
  useEffect(() => { if (!note) return; const id = setTimeout(() => setNote(0), 4000); return () => clearTimeout(id); }, [note]);
  return <>
    {open && !asks && <Panel from={from} onClose={() => setOpen(false)} />}
    <p className="search-note" role="status" data-added="" data-on={note > 0 || undefined}>{note > 0 && "Something waits for your answer. Search again after it."}</p>
  </>;
}

function Panel({ from, onClose }: { from: () => SearchFrom; onClose: () => void }) {
  const [query, setQuery] = useState(""), [asked, setAsked] = useState<SearchAsked>(NOTHING_ASKED), [chosen, setChosen] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), here = from(), { projectId, ready } = here;
  const add = (part: Partial<SearchAsked>) => setAsked((was) => ({ ...was, ...part }));
  useEffect(() => {
    let gone = false;
    askAlways(projectId, ready, (part) => { if (!gone) add(part); });
    return () => { gone = true; };
  }, [projectId, ready]);
  useEffect(() => field.current?.focus(), []); // after the sheet has noted where the keyboard was: `autoFocus` would be before that
  const typed = query.trim();
  useEffect(() => {
    if (typed.length < 2 || typed.startsWith("/")) { add({ files: [], inside: [], partly: false, locked: [], pictures: [], chats: [] }); return; }
    let gone = false;
    const id = setTimeout(() => askFor(projectId, typed, (part) => { if (!gone) add(part); }), 150);
    return () => { gone = true; clearTimeout(id); };
  }, [typed, projectId]);

  // Made anew only when something it says has changed, not with every word the AI writes meanwhile.
  const said = JSON.stringify({ ...here, now: 0, do: 0 });
  const entries = useMemo(() => searchList(from(), asked), [said, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // The new look opens short: a few things that work now and the last chats; all the rest is found by typing.
  const soft = newLook();
  const groups = useMemo(() => (soft && !query.trim() ? opening(find(entries, query)) : find(entries, query)), [entries, query, soft]), flat = groups.flatMap((g) => g.items);
  // What was chosen stays chosen when more is found a moment later: Enter does what the person saw.
  const first = useRef<{ query: string; id: string | null }>({ query: "", id: null });
  if (first.current.query !== query || !flat.some((e) => e.id === first.current.id)) first.current = { query, id: flat[0]?.id ?? null };
  const at = Math.max(0, flat.findIndex((e) => e.id === (chosen ?? first.current.id))), entry = flat[at] as Entry | undefined;
  useEffect(() => { const el = list.current; if (!el) return; if (at === 0) el.scrollTop = 0; else el.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [at, query]);

  /** Looked at once more in the moment it is pressed: what was possible when the list was made may not be any more. The search is gone and the keyboard back before anything is done. */
  const pick = (id: string | undefined, key?: string) => {
    const e = searchList(from(), asked).find((x) => x.id === id);
    if (!e || e.off) return;
    if (key) hushHeld(key);
    flushSync(onClose);
    leavePages();
    e.run();
  };
  const onKey = (e: Key<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    const by = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (by && !e.metaKey && !e.altKey && !e.ctrlKey) { e.preventDefault(); setChosen(flat[step(at, by, flat.length)]?.id ?? null); return; }
    if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); setChosen(flat[Math.min(flat.length - 1, Math.max(0, at + (e.key === "PageDown" ? 8 : -8)))]?.id ?? null); return; }
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(entry?.id, "Enter"); return; }
    if (!(e.metaKey || e.ctrlKey)) return;
    // The shortcut of something in the list does it from here too.
    const keys = combo(e.nativeEvent), its = keys === "mod+k" ? undefined : entries.find((x) => x.keys === keys);
    if (its) { e.preventDefault(); e.stopPropagation(); pick(its.id); }
  };

  return (
    <Sheet title="Search over everything" size="large" onClose={onClose} data-testid="search" data-added=""
      head={<div className="search-head">
        <Icon name="search" size={20} />
        <input ref={field} className="search-field" type="text" role="combobox" aria-label="Search over everything" aria-expanded="true" aria-controls="search-found" aria-activedescendant={entry ? `search-${at}` : undefined} autoComplete="off" spellCheck={false}
          placeholder="What do you want to do, open or find?" value={query} onChange={(e) => { setQuery(e.target.value); setChosen(null); }} onKeyDown={onKey} />
        <IconButton icon="x" label="Close" onClick={onClose} />
      </div>}>
      <p className="sr-only" role="status">{typed ? (flat.length ? `${flat.length + groups.reduce((n, g) => n + g.more, 0)} found` : "Nothing found") : ""}</p>
      <div className="search-body">
        <div ref={list} id="search-found" className="search-found" role="listbox" aria-label="What was found">
          {groups.map((g) => <div key={g.group} role="group" aria-label={g.group}>
            <div className="search-group" aria-hidden="true">{g.group}</div>
            {g.items.map((e) => { const n = flat.indexOf(e); return (
              <div key={e.id} id={`search-${n}`} role="option" className="search-row" data-id={e.id} aria-selected={n === at} aria-disabled={e.off ? true : undefined} onMouseDown={(m) => m.preventDefault()} onMouseMove={() => { if (n !== at) setChosen(e.id); }} onClick={() => pick(e.id)}>
                <Icon name="arrowRight" size={16} />
                <span className="search-words"><span className="ellipsis">{e.label}</span>{(e.off ?? e.says) && <small className={e.off ? "search-off" : "search-says"}>{e.off ?? e.says}</small>}</span>
                {e.note && <span className="search-at">{e.note}</span>}{e.keys && <Kbd keys={e.keys} />}
              </div>); })}
            {g.more > 0 && <p className="search-more">{g.more} more, keep typing</p>}
          </div>)}
          {projectId && typed.length >= 3 && !typed.startsWith("/") && <p className="search-more">{asked.partly ? "Not every file was looked inside. " : ""}{named("With a password, so not looked inside", asked.locked)}{named("Pictures only (scanned), so no words to search", asked.pictures)}Pictures and old .ppt files are not searched.</p>}
          {!flat.length && <div className="k-state" role="presentation"><strong>Nothing found</strong><p>Try another word for it, or a word from the chat or the file.</p></div>}
        </div>
        {(!soft || query.trim() !== "" && /^(file|chat):/.test(entry?.id ?? "")) && entry && <aside className="search-look" aria-hidden="true"><Look key={entry.id} entry={entry} projectId={projectId} /></aside>}
      </div>
    </Sheet>
  );
}

/** At opening: six things that can be done now and five chats; nothing greyed out, no count of what is not shown. */
function opening(all: Found[]): Found[] {
  let room = 6;
  return all.flatMap((g) => {
    if (g.group === "Chats") return [{ ...g, items: g.items.filter((e) => !e.off).slice(0, 5), more: 0 }];
    if (g.group !== "Do" && g.group !== "Go to") return [];
    const items = g.items.filter((e) => !e.off).slice(0, room);
    room -= items.length;
    return [{ ...g, items, more: 0 }];
  }).filter((g) => g.items.length);
}

/** What is chosen, larger, at the right where there is room: its name, what it does, its keys; of a file how it begins. */
function Look({ entry, projectId }: { entry: Entry; projectId: string | null }) {
  const [file, setFile] = useState<Preview | null>(null), path = entry.id.startsWith("file:") ? entry.id.slice(5) : null;
  useEffect(() => {
    if (!path || !projectId) return;
    let gone = false;
    const id = setTimeout(() => void previewFile(projectId, path).then((f) => { if (!gone) setFile(f); }, quiet("the file can be opened all the same")), 120);
    return () => { gone = true; clearTimeout(id); };
  }, [path, projectId]);
  return <>
    <span className="search-kind">{entry.group}</span>
    <h3>{entry.label}</h3>
    {entry.says && <p>{brand(entry.says)}</p>}
    {entry.off && <p className="search-why"><Icon name="info" size={16} /><span>{entry.off}</span></p>}
    {entry.keys && !entry.off && <Kbd keys={entry.keys} />}
    {file?.kind === "text" && <pre>{file.text.slice(0, 1200)}</pre>}
    {file?.kind === "image" && <img alt="" src={`data:${file.mime};base64,${file.base64}`} />}
  </>;
}
