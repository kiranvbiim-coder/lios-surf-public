import "../pages.css";
import "./settingsPanel.css";
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { About } from "../About";
import { HelpList, HelpPage } from "../help/HelpPages";
import { LEAVES, helpOf, helpPart } from "../help/list";
import { Advanced } from "../Advanced";
import { useNamesHidden } from "../accountNames";
import { useAskAgain } from "../askAgain";
import { useProfile } from "../Profile";
import { openTeam, useTeamHere } from "../teampart/TeamSwitch";
import { AllSettings, useSettings } from "../AllSettings";
import { useControl } from "../control";
import { useDevView } from "../devView";
import { quiet } from "../failed";
import { Icon } from "../icons";
import { aboutInfo, listModules, sessionView } from "../ipc";
import { Button, Field, IconButton, Tabs, Tick } from "../kit/parts";
import { stands } from "../motion";
import { Safety } from "../Safety";
import { ChatSettings, Control, Look } from "../Settings";
import { SupportFile } from "../SupportFile";
import { Updates } from "../Updates";
import { Backup } from "../backup/Backup";
import { HelperCards } from "../settings/HelperCards";
import { PictureLinks } from "../settings/PictureLinks";
import { ProvidersAndModels } from "../settings/ProvidersAndModels";
import { ShorteningOrder } from "../settings/ShorteningOrder";
import { SpeedAndPrice } from "../settings/SpeedAndPrice";
import { ToolRules } from "../settings/ToolRules";
import { WebPage } from "../settings/WebPage";
import { getLetters, getWords } from "../theme";
import { useUsed } from "../used";
import { UsageLimitSettings } from "../UsageLimit";
import { WorkspaceScreen } from "../WorkspaceScreen";
import { type PagesApi, StagePage } from "./pages";
import type { PageId } from "./stageNav";
import { useWish } from "./wish";
import { newLook } from "../newlook/look";

/** Everything there is to set and to look up, beside the chat: one list of words, each with what is set now, and under each word one page. Each thing has one place.
 *  `words` are what the search finds a part by; `tone` is the colour of the part, of its name, its headings and its switches (one of the colours of words, tokens.css). */
export const PARTS = [
  { id: "ai", label: "AI and model", tone: "title", words: "account model sign in change endpoint key fallback", page: "account" },
  { id: "safety", label: "Safety", tone: "strong", words: "safety what the ai may do ask act on its own pause hidden secrets keys stop", page: "settings", part: "safety" },
  { id: "look", label: "Look", tone: "stress", words: "how it looks letters font text size larger smaller colours of words show the work thinking space between lines density contrast see-through glass movement motion calm hide names amounts share screen", page: "settings", part: "look" },
  { id: "memory", label: "What LiOS remembers", tone: "stress", words: "memory what the ai remembers facts forget learned about me", page: "memory" },
  { id: "folder", label: "This folder", tone: "link", words: "your workspace folder files check my setup git history bring over chats import other program", page: "settings", part: "setup" },
  { id: "skills", label: "Skills and tools", tone: "figure", words: "suites library skills extensions tool servers modes", page: "suites" },
  { id: "usage", label: "Usage and limits", tone: "code", words: "usage limit cost dollars money tokens stop at remind", page: "usage" },
  { id: "chat", label: "This chat", tone: "title", words: "chat tools goal side question queue name fork rewind shortcuts", page: "tools" },
  { id: "help", label: "Help", tone: "link", words: "help pages how to what leaves your computer what is new backup support file problem about version legal notices licence advanced developer mode troubleshooting", page: "settings", part: "help" },
  { id: "rules", label: "Rules for tools", tone: "strong", words: "tools allow ask never always approval permission rule commands", page: "settings", part: "rules" },
  { id: "helpers", label: "Each helper", tone: "figure", words: "helpers one by one agents model second opinion advisor hand over fast on off", page: "settings", part: "helpers" },
  { id: "providers", label: "Providers and models", tone: "title", words: "providers models order first turn off next model kinds of work", page: "settings", part: "providers" },
  { id: "speed", label: "Speed and price", tone: "code", words: "speed price fast cheap slow priority cost tier", page: "settings", part: "speed" },
  { id: "pictures", label: "Pictures as links", tone: "link", words: "pictures images links upload service key imgur dropbox", page: "settings", part: "pictures" },
  { id: "shortening", label: "Long chats", tone: "stress", words: "shorten shrink compact long chat summary limit percent", page: "settings", part: "shortening" },
  { id: "web", label: "Web", tone: "link", words: "web internet search services order key tavily exa parallel kagi searxng read pages", page: "settings", part: "web" },
  { id: "all", label: "All settings", tone: "strong", words: "every setting of the ai", page: "settings", part: "all" },
] as const satisfies readonly { id: string; label: string; tone: string; words: string; page: PageId; part?: string }[];
type Part = (typeof PARTS)[number];
export type PartId = Part["id"];

const TOOL_TABS = [{ id: "suites", label: "Suites" }, { id: "library", label: "Library" }, { id: "skills", label: "Skills" }, { id: "servers", label: "Servers" }, { id: "modes", label: "Modes" }] as const;
/** What the search and the menus ask of "settings" by name, and the part it means. */
const ASKED: Record<string, PartId> = { look: "look", setup: "folder", safety: "safety", help: "help", backup: "help", support: "help", developer: "help", about: "help", may: "safety", rules: "rules", helpers: "helpers", providers: "providers", speed: "speed", pictures: "pictures", shortening: "shortening", web: "web" };

/** The part a page belongs to; `null`: the list of all of them. */
export function partOf(page: PageId, part?: string): PartId | null {
  if (page === "settings") return part?.startsWith("all") ? "all" : part?.startsWith("help:") ? "help" : ASKED[part ?? ""] ?? null;
  if (page === "account" || page === "endpoint") return "ai";
  if (page === "usage" || page === "memory") return page;
  if (page === "bring") return "folder";
  if (page === "ownhelpers") return "helpers";
  return page === "tools" ? "chat" : "skills";
}
export const partsFor = (query: string): readonly Part[] => { const words = query.trim().toLowerCase(); return words ? PARTS.filter((p) => `${p.label} ${p.words}`.toLowerCase().includes(words)) : PARTS; };

/** What is set now, in a word or two, for each part that has such a word. What is not known is left out. */
function useNow(api: PagesApi, changed: number): Partial<Record<PartId, string>> {
  const { paused, level, permission } = useControl(), used = useUsed(useNamesHidden());
  const again = useAskAgain(), [model, setModel] = useState<string>(), [suites, setSuites] = useState<number>(), [version, setVersion] = useState<string>();
  useEffect(() => {
    void sessionView().then((v) => setModel(v.model && v.model.provider !== "lios-signin" ? v.model.name : undefined), quiet("the list then names no model"));
    void listModules().then((v) => setSuites(v.modules.filter((m) => m.enabled).length), quiet("the list then counts no Suites"));
    void aboutInfo().then((i) => setVersion(i.version), quiet("the list then names no version"));
  }, [again]);
  return {
    ai: model, usage: used, folder: api.folder ?? undefined, help: version && `Version ${version}`, all: changed ? `${changed} changed` : undefined,
    look: `${{ mix: "Mix", ember: "Ember", mint: "Mint", violet: "Violet" }[getWords()]}, ${{ look: "Surf letters", terminal: "typewriter", plain: "plain", book: "book" }[getLetters()]}`,
    skills: suites === undefined ? undefined : suites === 1 ? "1 Suite" : `${suites} Suites`,
    safety: paused === undefined || paused === null || !level ? undefined : paused ? "Paused" : permission === "plan" ? "Only talk" : level === "auto" ? "On its own" : "Ask first",
  };
}

/** Where the word stood that was pressed, or the title one came back from: the same word goes from the one place to the other, so one sees where one went. */
let left: { part: PartId; x: number; y: number } | null = null;
const leaves = (part: PartId, el: Element | null | undefined) => { const r = el?.getBoundingClientRect(); left = r ? { part, x: r.left, y: r.top } : null; };
function arrives(part: PartId, el: HTMLElement | null) {
  const from = left?.part === part ? left : null; left = null;
  if (!from || !el || stands()) return;
  const r = el.getBoundingClientRect();
  el.animate([{ transform: `translate(${from.x - r.left}px, ${from.y - r.top}px)` }, { transform: "none" }], { duration: 380, easing: "cubic-bezier(.2, .9, .25, 1)" });
}

/** The list: the arrow goes to the word under the hand or the keyboard, the others step back. */
function Words({ parts, now, from, onPick, team, here }: { /** The page that is open beside the list. */ here?: PartId | null; /** The team, where this build has one: it opens its own place. */ team?: string; parts: readonly Part[]; now: Partial<Record<PartId, string>>; /** The part one comes back from. */ from: PartId | null; onPick: (p: Part) => void }) {
  const list = useRef<HTMLUListElement>(null), [at, setAt] = useState<number | null>(null), rows = () => [...list.current!.querySelectorAll<HTMLButtonElement>(".sp-word")];
  useLayoutEffect(() => { if (from) { const row = rows()[parts.findIndex((p) => p.id === from)]; arrives(from, row?.querySelector("b") ?? null); if (!document.activeElement || document.activeElement === document.body) row?.focus({ preventScroll: true }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The arrow goes to the row by one number on the list; leaving, it fades where it stands.
  useLayoutEffect(() => { if (at !== null) list.current?.style.setProperty("--row", String(at)); }, [at]);
  const keys = (e: KeyboardEvent) => {
    const all = rows(), i = all.indexOf(document.activeElement as HTMLButtonElement), to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : null;
    if (to === null || !all[to]) return;
    e.preventDefault(); all[to].focus();
  };
  return <ul ref={list} className="sp-words" data-at={at === null ? undefined : ""} onKeyDown={keys} onPointerLeave={() => setAt(null)}>
    <li className="sp-arrow" aria-hidden="true"><Icon name="arrowRight" size={16} /></li>
    {parts.map((p, i) => <li key={p.id} data-tone={p.tone}><button type="button" className="sp-word" data-part={p.id} aria-current={p.id === here ? "page" : undefined} data-on={at === i || undefined} onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)} onClick={(e) => { leaves(p.id, e.currentTarget.querySelector("b")); onPick(p); }}>
      <b>{p.label}</b>{now[p.id] && <span>{now[p.id]}</span>}</button></li>)}
    {team && <li data-tone="stress"><button type="button" className="sp-word" data-part="team" data-on={at === parts.length || undefined} onPointerEnter={() => setAt(parts.length)} onFocus={() => setAt(parts.length)} onBlur={() => setAt(null)} onClick={openTeam}><b>{team}</b></button></li>}
  </ul>;
}

/** `page` and `part` come from the way the shell keeps, so every button, key, typed command and search opens its own place, and Back goes back. */
export function SettingsPanel({ page, part, api }: { page: PageId; part?: string; api: PagesApi }) {
  const at = partOf(page, part), is = PARTS.find((p) => p.id === at), [query, setQuery] = useState(""), [onlyChanged, setOnlyChanged] = useState(false), all = useSettings(), dev = useDevView(), me = useProfile(), here = useTeamHere();
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), was = useRef<PartId | null>(at), [cameFrom, setCameFrom] = useState<PartId | null>(null);
  const [beside, setBeside] = useState(""), [advanced, setAdvanced] = useState(false), [told, setTold] = useState<string | null>(null), words = query.trim(), changed = Object.keys(all.changed).filter((k) => k in all.defs).length, now = useNow(api, changed);
  const show = (what: string | undefined) => { setQuery(what?.startsWith("all:") ? what.slice(4) : ""); if (what === "developer") setAdvanced(true); };
  useEffect(() => show(page === "settings" ? part : undefined), [page, part]);
  // Whoever comes from the search has the keyboard: it goes to the part that was looked for, at its first thing to press.
  useWish("settings-part", (what) => {
    if (what !== (part ?? page)) return;
    if (page === "settings") show(what === page ? undefined : what);
    const reach = (again: number): void => { const to = box.current?.querySelector<HTMLElement>(`${{ developer: "[data-testid=advanced] .k-check ", limit: "[data-testid=usage-limit] .p-amount ", backup: "[data-testid=backup] ", support: "[data-testid=help] ", about: "[data-testid=about] " }[what as string] ?? ""}:is(button, input, select, textarea, a[href]):not(:disabled)`) ?? null; if (to) { to.focus(); to.scrollIntoView({ block: "nearest" }); } else if (again) setTimeout(() => reach(again - 1), 100); };
    setTimeout(() => reach(8), 60);
  });
  useLayoutEffect(() => {
    box.current?.scrollTo(0, 0);
    if (at && at !== was.current) { arrives(at, title.current); if (!document.activeElement || document.activeElement === document.body) title.current?.parentElement?.querySelector("button")?.focus({ preventScroll: true }); }
    was.current = at;
  }, [at]);
  const helpPage = at === "help" ? helpOf(part) : null;
  useLayoutEffect(() => { box.current?.scrollTo(0, 0); }, [helpPage]);
  const go = (p: Part) => { setQuery(""); api.open(p.page, "part" in p ? p.part : undefined); };
  const home = () => { if (at) leaves(at, title.current); setCameFrom(at); setQuery(""); api.open("settings"); };
  const list = <><Tick on={onlyChanged} onChange={setOnlyChanged}>Changed only ({changed})</Tick><AllSettings all={all} query={query} onlyChanged={onlyChanged} devSwitch={dev} onPick={() => setQuery("")} /></>;
  const body = (): ReactNode => {
    switch (at) {
      case "look": return <Look />;
      case "folder": return page === "bring" ? <StagePage page={page} part={part} api={api} /> : <><WorkspaceScreen projectId={api.projectId} />{api.projectId && <div className="k-actions"><Button onClick={() => api.open("history")}>History of your files</Button><Button onClick={() => api.open("git")}>Git</Button><Button onClick={() => api.open("bring")}>Bring over chats</Button></div>}</>;
      case "safety": return <><Control looks={false} /><Safety /><div className="k-actions"><Button onClick={() => api.open("settings", helpPart(LEAVES))}>What leaves your computer</Button></div></>;
      case "help": return helpPage ? <HelpPage id={helpPage} onOpen={(id) => api.open("settings", id ? helpPart(id) : "help")} onDo={api.run} /> : <><HelpList onOpen={(id) => api.open("settings", id ? helpPart(id) : "help")} /><Backup /><Updates /><SupportFile /><Advanced open={advanced} onOpen={setAdvanced} /><About /></>;
      case "rules": return <ToolRules />;
      case "helpers": return page === "ownhelpers" ? <StagePage page={page} part={part} api={api} /> : <><HelperCards /><div className="k-actions"><Button onClick={() => api.open("ownhelpers")}>Your own helpers…</Button></div></>;
      case "providers": return <ProvidersAndModels />;
      case "speed": return <SpeedAndPrice />;
      case "pictures": return <PictureLinks />;
      case "shortening": return <ShorteningOrder />;
      case "web": return <WebPage />;
      case "all": return list;
      case "skills": return <><Tabs label="Skills and tools" tabs={TOOL_TABS} value={TOOL_TABS.find((t) => t.id === page)?.id ?? "suites"} onChange={(to) => api.open(to)} /><StagePage page={page} part={part} api={api} /></>;
      case "usage": return <><StagePage page={page} part={part} api={api} />{part !== "all" && <UsageLimitSettings projectId={api.projectId} />}</>;
      case "chat": return <><StagePage page={page} part={part} api={api} />{api.projectId && <ChatSettings projectId={api.projectId} />}</>;
      default: return <StagePage page={page} part={part} api={api} />;
    }
  };
  const find = <Field type="search" label="Find a setting" labelHidden aria-label="Search settings" placeholder="Find a setting" value={query} onChange={setQuery} />, found = words ? partsFor(words).filter((p) => p.id !== "all") : [];
  const inside = is && !(words && at !== "all");
  return (
    <section className="sp" data-testid="settings-panel" data-tone={inside ? is.tone : undefined} aria-label="Settings">
      <header>{inside && <IconButton icon="arrowLeft" label="All of the settings" onClick={home} />}
        {!inside && me.sign}<h2 ref={title}>{inside ? is.label : newLook() ? "Settings" : me.name}{!inside && <small>{newLook() ? me.name : me.at}</small>}</h2>
        {inside && at !== "all" && <IconButton data-testid="explain" icon="info" label={told === at ? "Hide the explanations" : "Explain this page"} pressed={told === at} onClick={() => setTold(told === at ? null : at)} />}
        <IconButton icon="x" label="Close Settings" onClick={api.close} /></header>
      {/* The new look: on a wide pane the list stays at the left of the page that is open (panels.css hides it on a narrow one). */}
      {newLook() && inside && <nav className="sp-side" aria-label="All of the settings"><Field type="search" label="Find a setting" labelHidden aria-label="Search settings" placeholder="Find a setting" value={beside} onChange={setBeside} /><Words parts={partsFor(beside)} now={now} from={null} here={at} onPick={(p) => { setBeside(""); go(p); }} /></nav>}
      <div ref={box} className="sp-body" data-part={inside ? at ?? undefined : "words"} data-told={told === at || undefined} key={inside ? at : "words"} data-testid={inside ? "settings-screen" : "settings-words"}>
        {!inside || at === "all" ? find : null}
        {inside ? body() : words ? <>{found.length > 0 && <Words key="found" parts={found} now={now} from={null} onPick={go} />}{list}</> : <Words parts={PARTS} now={now} from={cameFrom} onPick={go} team={here === "on" ? "Your team" : here === "off" ? "Work with other people" : undefined} />}
      </div>
    </section>
  );
}
