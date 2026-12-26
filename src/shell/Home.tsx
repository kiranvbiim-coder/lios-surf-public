import { showBoards } from "../board/view";
import { useEffect, useState, useRef, useLayoutEffect } from "react";
import { showScreen } from "../screens/contract";
import { homeScreen } from "./homeScreen";
import { firstStart } from "./AppShell";
import { greeting } from "../EmptyState";
import { setYourName, useYourName } from "../yourName";
import { ChromeOffer } from "./ChromeOffer";
import { News } from "../news/News";
import { tourDue } from "../tour/chapters";
import { wish } from "./wish";
import { Icon, type IconName } from "../icons";
import { Button } from "../kit/parts";
import { CutWord } from "../pageParts";
import { ux } from "../uxText";
import { quiet } from "../failed";
import { openSavedJobs } from "../jobs/view";
import { comingUp, when } from "../calendar/entries";
import { useCalendar, zone } from "../calendar/store";
import { showCalendar } from "../calendar/view";
import { showMyDay } from "../day/store";
import { showMail } from "../mail/store";
import { showRecordings } from "../recordings/view";
import { openTeam, useTeamHere } from "../teampart/TeamSwitch";
import { newLook } from "../newlook/look";
import { listDrafts } from "../office/drafts";
import { OFFICE_CLOSED, openOffice } from "../office/open";

/** One line to press: a sign, what it is, and a quiet word at the right. */
export function Line({ icon, title, note, more, onClick, disabled }: { icon: IconName; title: string; note?: string; more?: string; onClick: () => void; disabled?: boolean }) {
  return <button type="button" className="stage-line" title={more} onClick={onClick} disabled={disabled}><Icon name={icon} size={16} /><span className="ellipsis">{title}</span>{note && <small>{note}</small>}</button>;
}

export interface HomeRow { id: string; title: string; note?: string; /** It stands still until the person answers. */ waits?: boolean; /** Something to try, from a Suite: always shown, also where there is little room. */ example?: boolean; /** It came while the person looked elsewhere: before everything else. */ away?: boolean; /** Finished work to look at. */ ready?: boolean; /** A file of the folder. */ file?: boolean; onClick: () => void }
let opened = false;

/** The words over the place before anything was asked: the greeting at the left, over the message box, and at the right what waits or can be gone on with.
 *  Nothing is made up: without a row the right side stays empty. It is always in the page, so it can go and come; `on` says whether it is there now. */
export function Home({ on, first, suites, rows }: { on: boolean; /** What has to be chosen before anything can be asked. */ first: { says: string; more?: string; label: string; onClick: () => void } | null; /** No Suite is installed: the invitation. */ suites: { onAdd: () => void; onConnect: () => void } | null; rows: HomeRow[] }) {
  const [opening, setOpening] = useState(() => { const now = opened ? null : firstStart() ? "first" : "again"; opened = true; return now; });
  /** The first start ends here: a folder is chosen and an AI answers. Then the name stands over the land once, until the program is opened again. */
  const [begins] = useState(firstStart);
  // Strangers' words: shown here, never in what the AI reads of Home.
  const coming: HomeRow[] = comingUp(useCalendar().events, Date.now(), zone(), 3).map((e) => ({ id: `calendar ${e.id}`, title: e.title, note: when(e, zone()), onClick: () => showCalendar() }));
  // Whoever begins to write does not wait for the letters.
  useEffect(() => { if (!opening) return; const end = () => setOpening(null); const id = setTimeout(end, opening === "first" ? 6500 : 3000); for (const e of ["keydown", "pointerdown"]) window.addEventListener(e, end); return () => { clearTimeout(id); for (const e of ["keydown", "pointerdown"]) window.removeEventListener(e, end); }; }, [opening]);
  /** Office work that was not saved, so that after a crash it is found without knowing which screen it was in. */
  const [unsaved, setUnsaved] = useState<HomeRow[]>([]), you = useYourName(), [naming, setNaming] = useState<string | null>(null), name = newLook() ? you.name : "";
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => void listDrafts().then((all) => setUnsaved(all.map(({ name: draft, kind, title }) => ({ id: `draft:${draft}`, title, note: "not saved", onClick: () => openOffice({ kind, from: "new", draft }) }))), quiet("no unsaved work can be looked for"));
    // The screen that closes still removes its own copy: the list is read a moment later.
    const later = () => { timer = setTimeout(look, 500); };
    look();
    window.addEventListener(OFFICE_CLOSED, later);
    return () => { clearTimeout(timer); window.removeEventListener(OFFICE_CLOSED, later); };
  }, []);
  const people = useTeamHere(); // "no": this build has no team part
  // The AI in any chat reaches Home: titles and states only, never what is in the work, and the ways into the other parts.
  const now = useRef<string[]>([]);
  now.current = rows.filter((r) => !r.example && !r.file).map((r) => `${r.title}: ${r.waits ? "waits for the person" : r.ready ? "ready to look at" : r.note ?? "can be gone on with"}`);
  useEffect(() => showScreen(homeScreen(() => now.current)), []);
  // Ideas to try give way whole: as many as fit in the cards' room, never one cut at the lower edge.
  const cards = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = cards.current;
    if (!on || !box || !newLook()) return;
    const fit = () => {
      const ideas = [...box.querySelectorAll<HTMLElement>('ul[aria-label="Things to try"] > li')];
      for (const idea of ideas) idea.hidden = false;
      for (let at = ideas.length - 1; at > 0 && box.scrollHeight > box.clientHeight + 1; at--) ideas[at]!.hidden = true;
    };
    fit();
    // The room is that of the window's Home; the cards' own height only follows from what stands in them.
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    seen?.observe(box.parentElement!);
    for (const card of box.children) seen?.observe(card);
    void document.fonts?.ready.then(fit);
    return () => seen?.disconnect();
  });
  // Nothing above may touch the message box, which stands over this page: what matters least gives way, whole.
  const said = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Only while the page is seen: measuring lays the whole window out again, and with a long chat under it that was a quarter of each arriving word.
    const say = said.current, box = document.querySelector<HTMLElement>(".rail .composer");
    if (!on || !say || !box || !newLook()) return;
    const fit = () => {
      const parts = [...say.children] as HTMLElement[];
      for (const part of parts) part.hidden = false;
      delete say.dataset.tight;
      // A notice stands on the box: the room ends above it. The offer of Chrome and last the greeting give way to it; the two first steps never do.
      const top = Math.min(...[box, ...box.parentElement!.querySelectorAll<HTMLElement>(":scope > .banner")].filter((e) => e.offsetHeight).map((e) => e.getBoundingClientRect().top)) - 8;
      const touches = () => parts.some((p) => !p.hidden && !p.matches(".k-actions, .home-wall") && p.getBoundingClientRect().bottom > top);
      for (const least of [".home-suites", ".home-tour", ".home-name", ".home-ask", ".home-chrome", "h1"]) {
        if (!touches()) return;
        for (const part of parts) if (part.matches(least)) part.hidden = true;
      }
      // Two notices and a first step on a small window: the step's card draws itself together.
      if (touches()) say.dataset.tight = "";
    };
    fit();
    const seen = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    seen?.observe(box);
    seen?.observe(box.parentElement!);
    seen?.observe(say.parentElement!);
    say.addEventListener("animationend", fit);
    void document.fonts?.ready.then(fit);
    return () => { seen?.disconnect(); say.removeEventListener("animationend", fit); };
  });
  const waiting = rows.filter((r) => r.waits);
  const words = greeting(), lines = name ? [words.replace(/\.$/, ","), `${name}.`] : words.split(" ").length > 1 ? words.split(/ (?=\S+$)/) : [words];
  const text = lines.map((l) => <span key={l}>{l}</span>);
  return (
    <div className="home layer" data-on={on || undefined} data-opening={opening ?? undefined} inert={!on} aria-hidden={!on} data-testid="empty-state">
      {begins && !opening && !first && <CutWord>LiOS-Surf</CutWord>}
      {newLook() && !first && <p className="home-wall" aria-hidden="true">{["Sheets.", "Documents.", "Presentations.", "Saved jobs."].map((w) => <span key={w}>{w}</span>)}</p>}
      <div className="home-say" ref={said}>
        <h1><span className="home-outline" aria-hidden="true">{text}</span><span className="home-window"><span className="home-sweep"><span className="home-full">{text}</span></span></span><span className="home-front" aria-hidden="true"><i /></span><span className="home-blur" aria-hidden="true">{text}</span></h1>
        <p className="home-ask">What shall we work on?</p>
        {newLook() && !first && you.unknown && (naming === null ? <button type="button" className="home-name" onClick={() => setNaming("")}>Add your name</button>
          : <form className="home-name" onSubmit={(e) => { e.preventDefault(); setYourName(naming); setNaming(null); }}>
              <input aria-label="Your name" placeholder="Your name" autoFocus maxLength={40} value={naming} onChange={(e) => setNaming(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); setNaming(null); } }} />
              <button type="submit" disabled={!naming.trim()}>Save</button><small>Stays on this computer.</small>
            </form>)}
        {newLook() && !first && waiting.length > 0 && <button type="button" className="home-yes" onClick={waiting[0].onClick}>{waiting.length === 1 ? `${waiting[0].title} needs your yes` : `${waiting.length} chats need your yes`}</button>}
        {newLook() && !first && <ChromeOffer />}
        {newLook() && !first && tourDue(firstStart()) && <button type="button" className="home-later home-tour" onClick={() => wish("tour")}>Take the tour</button>}
        {newLook() && !first && !tourDue(firstStart()) && <News />}
        {first && <div className="home-first" data-step={first.more ? 2 : 1}>{newLook() && first.more && <small className="home-done">Step 1 · Your folder ✓</small>}<p>{first.says}</p>{first.more && <p data-added="">{first.more}</p>}<button type="button" className="big-button" onClick={first.onClick}>{first.label}</button></div>}
        {!first && <div className="k-actions" data-added=""><Button quiet onClick={() => showMyDay()}>My day</Button><Button quiet onClick={() => openOffice({ kind: "sheet", from: "new" })}>New sheet</Button><Button quiet onClick={() => openOffice({ kind: "doc", from: "new" })}>New document</Button><Button quiet onClick={() => openOffice({ kind: "slides", from: "new" })}>New presentation</Button>{newLook() && <Button quiet onClick={() => wish("tour", "examples")}>Try a big job</Button>}<Button quiet onClick={() => showBoards()}>Surf board</Button><Button quiet onClick={openSavedJobs}>Saved jobs</Button><Button quiet onClick={() => showCalendar()}>Calendar</Button><Button quiet onClick={() => showMail()}>Mail</Button><Button quiet data-wide="" onClick={() => showRecordings()}>Recordings</Button>{people !== "no" && <Button quiet onClick={openTeam}>People</Button>}</div>}
        {suites && <div className="home-suites"><p>{ux.noSuitesIntro}</p><Button onClick={suites.onAdd}>{ux.noSuitesAdd}</Button><Button quiet onClick={suites.onConnect}>{ux.noSuitesConnect}</Button></div>}
      </div>
      {rows.length + unsaved.length + coming.length > 0 && <div ref={cards} className="home-rows">
        {[["Coming up", coming], ["Questions for you", rows.filter((r) => r.waits)], ["Unsaved work", unsaved], ["Ready to check", rows.filter((r) => r.ready && !r.waits)], ["While you were away", rows.filter((r) => r.away && !r.ready && !r.waits)], ["Things to try", rows.filter((r) => r.example)], ["Go on with", rows.filter((r) => !r.example && !r.file && !r.away && !r.waits && !r.ready)], ["Files changed last", rows.filter((r) => r.file)]].map(([name, some]) => some.length > 0 && <ul key={name as string} aria-label={name as string} data-added={name === "Questions for you" || name === "Unsaved work" || name === "Ready to check" || name === "Files changed last" ? "" : undefined}>
          {(some as HomeRow[]).map((r) => <li key={r.id}><button type="button" className="home-row" data-waits={r.waits || undefined} data-example={r.example || undefined} onClick={r.onClick} title={r.example ? r.title : undefined}><span className="ellipsis">{r.title}</span><small>{r.note}</small></button></li>)}
        </ul>)}
      </div>}
    </div>
  );
}
