import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { comingUp, freeSlots, lineOf, when } from "../calendar/entries";
import { saveEntry } from "../calendar/make";
import { calendarNow, type Entry, hearCalendar, readCalendar, removeCalendar, setCalendar, zone } from "../calendar/store";
import { showCalendar } from "../calendar/view";
import { quiet } from "../failed";
import { humanErrorOr } from "../humanError";
import { Icon } from "../icons";
import { allJobs, hearJobs, jobsNow } from "../jobs/store";
import { openSavedJobs } from "../jobs/view";
import { Button, Field, Notice, Row } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { localDate } from "../mail/freeTime";
import { wish } from "../shell/wish";

const DAY = 86_400_000, WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const two = (n: number) => String(n).padStart(2, "0");
/** A day of the grid as YYYY-MM-DD; the grid counts in UTC, so no change of clocks moves a day. */
const key = (at: number) => new Date(at).toISOString().slice(0, 10);
const said = (at: number, how: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...how, timeZone: "UTC" }).format(at);
/** Whether an entry stands on this day (an all-day entry ends on the day after its last). */
const on = (e: Entry, day: string, here: string) => (e.allDay ? e.start <= day && day < e.end : localDate(Date.parse(e.start), here) <= day && day <= localDate(Date.parse(e.end) - 1, here));

/** The calendar over the whole window: the month with its entries, and beside it the day chosen, the jobs that run by themselves and everything the page had before. */
export function NewCalendar() {
  const calendar = useSyncExternalStore(hearCalendar, calendarNow), jobs = useSyncExternalStore(hearJobs, jobsNow);
  const [link, setLink] = useState(""), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const [title, setTitle] = useState(""), [day, setDay] = useState(""), [time, setTime] = useState(""), [minutes, setMinutes] = useState("30"), [words, setWords] = useState("");
  const here = zone(), now = Date.now(), today = localDate(now, here), start = Date.parse(`${day}T${time}`), length = Number(minutes);
  const daily = jobs.filter((j) => j.dailyAt !== null && j.dailyAt !== undefined).sort((a, b) => a.dailyAt! - b.dailyAt!);
  const input = useRef<HTMLInputElement>(null);
  const [month, setMonth] = useState(() => today.slice(0, 7)), [chosen, setChosen] = useState(today);
  /** What is open beside the month; nothing by itself. */ const [card, setCard] = useState<"connect" | "new" | "all" | null>(null);
  const toggle = (which: "connect" | "new" | "all") => setCard((now) => (now === which ? null : which));
  useEffect(() => { void allJobs().catch(quiet("the saved jobs' own page says why they cannot be read")); }, []);
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setWrong(null); try { await work(); } catch (e) { setWrong(humanErrorOr(e, "That did not work. Try again.")); } finally { setBusy(false); } };
  const first = Date.parse(`${month}-01T00:00:00Z`), from = first - ((new Date(first).getUTCDay() + 6) % 7) * DAY;
  const next = Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth() + 1, 1), weeks = Math.ceil((next - from) / (7 * DAY));
  const step = (by: number) => setMonth(key(Date.UTC(new Date(first).getUTCFullYear(), new Date(first).getUTCMonth() + by, 1)).slice(0, 7));
  const pick = (d: string) => { setChosen(d); setDay(d); setMonth(d.slice(0, 7)); };
  const connected = calendar.server !== null, of = (d: string) => calendar.events.filter((e) => on(e, d, here));
  const stale = now + 5 * DAY > calendar.knownTo;
  const ask = () => { const text = words.trim(); if (!text) return; showCalendar(false); wish("in-box", text); };

  return <Sheet title="Calendar" size="large" onClose={() => showCalendar(false)} data-testid="calendar"
    head={<header className="nl-cal-top">
      <button type="button" aria-expanded={card === "all"} onClick={() => toggle("all")}>All options</button>
      <button type="button" aria-label="Close" onClick={() => showCalendar(false)}>✕</button>
    </header>}>
    <div className="nl-cal">
      <div className="nl-cal-title">
        <p>Your days</p>
        <h1>{said(first, { month: "long" })}<span>{month.slice(0, 4)}</span></h1>
        <div>
          <button type="button" aria-label="Month before" onClick={() => step(-1)}>‹</button>
          <button type="button" onClick={() => pick(today)}>Today</button>
          <button type="button" aria-label="Month after" onClick={() => step(1)}>›</button>
        </div>
      </div>
      <div className="nl-cal-main">
        <div className="nl-cal-week" aria-hidden="true">{WEEKDAYS.map((d) => <span key={d}>{d}</span>)}</div>
        <div className="nl-cal-grid" data-weeks={weeks}>
          {Array.from({ length: weeks * 7 }, (_, i) => {
            const at = from + i * DAY, d = key(at), some = of(d);
            return <button type="button" key={d} className="nl-day" data-other={d.slice(0, 7) !== month || undefined} data-today={d === today || undefined} aria-pressed={d === chosen}
              aria-label={`${said(at, { weekday: "long", day: "numeric", month: "long" })}${some.length ? `, ${some.length} ${some.length === 1 ? "entry" : "entries"}` : ""}`} onClick={() => pick(d)}>
              <b>{new Date(at).getUTCDate()}</b>
              {some.slice(0, 2).map((e) => <span key={e.id} className="ellipsis" data-free={!e.busy || undefined}>{!e.allDay && <time>{new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: here }).format(new Date(e.start))} </time>}{e.title}</span>)}
              {some.length > 2 && <small>+{some.length - 2} more</small>}
              {daily.length > 0 && d >= today && d.slice(0, 7) === month && <em>↻ {daily.length} {daily.length === 1 ? "job" : "jobs"}</em>}
            </button>;
          })}
        </div>
        <form className="nl-say" onSubmit={(e) => { e.preventDefault(); ask(); }}>
          <input ref={input} value={words} onChange={(e) => setWords(e.target.value)} aria-label="Say what you want done" placeholder="Say: “every Friday, remind who owes” — it goes into your message" />
          <button type="submit" aria-label="Put in message" title="Put in message. Nothing is sent." disabled={!words.trim()}>↑</button>
        </form>
      </div>
      <div className="nl-cal-side">
        {wrong && <Notice kind="error">{wrong}</Notice>}
        {connected && calendar.problem && <Notice kind="warning">{calendar.problem} What you see is from the last good read.</Notice>}
        {connected && calendar.cut && <Notice kind="warning">The repeating entries were too many to read in full, so some are missing.</Notice>}
        {connected && calendar.skipped > 0 && <Notice kind="warning">{calendar.skipped} entries could not be read and are not shown.</Notice>}
        {connected && calendar.unknownZones.length > 0 && <Notice kind="warning">LiOS does not know these time zones, so those entries may stand at the wrong time: {calendar.unknownZones.join(", ")}.</Notice>}
        {card === null && connected && of(chosen).map((e) => <div key={e.id} className="nl-job" data-entry><i><Icon name="clock" size={18} /></i><span><b>{e.title}</b><small>{when(e, here)}{e.location ? ` (${e.location})` : ""}{e.tentative ? ", tentative" : ""}{e.busy ? "" : ", marked free"}</small></span></div>)}
        {card === null && daily.map((j) => <button type="button" key={j.id} className="nl-job" onClick={() => { showCalendar(false); openSavedJobs(); }}><i><Icon name="retry" size={18} /></i><span><b>{j.title}</b><small>Every day, {two(Math.floor(j.dailyAt! / 60))}:{two(j.dailyAt! % 60)}</small></span><em>open</em></button>)}

        {card === "connect" && <section className="nl-cal-card">
          <h3>Your calendar</h3>
          <p className="k-says">Paste the private address of your calendar. LiOS only reads it. In Google Calendar: Settings, your calendar, "Secret address in iCal format". In Outlook: Settings, Calendar, Shared calendars, Publish, the ICS link. In Apple Calendar: share the calendar as a public calendar and copy its link.</p>
          <p className="k-says">Whoever has this address can read your calendar. It is kept in this computer's password store and is in no backup.</p>
          <Field label="Calendar address" type="password" value={link} onChange={setLink} />
          <Button main busy={busy} disabled={!link.trim()} onClick={() => void act(async () => { await setCalendar(link); setLink(""); setCard(null); })}>Read it</Button>
        </section>}
        {card === "new" && <section className="nl-cal-card">
          <h3>Make an entry</h3>
          <p className="k-says">LiOS saves a calendar file. Open it to add the entry to your own calendar. Times are yours ({here}). Press a day in the month to fill in its date.</p>
          <Field label="Title" value={title} onChange={setTitle} />
          <Field label="Day (YYYY-MM-DD)" value={day} onChange={setDay} />
          <Field label="Time (HH:MM)" value={time} onChange={setTime} />
          <Field label="Minutes" value={minutes} onChange={setMinutes} />
          <Button main disabled={!title.trim() || !Number.isFinite(start) || !(length > 0)} onClick={() => void act(() => saveEntry({ title: title.trim(), start, end: start + length * 60_000 }))}>Save the file</Button>
        </section>}
        {card === "all" && <section className="nl-cal-card">
          {!connected && <>
            <p className="k-says">No calendar is connected yet.</p>
            <Button onClick={() => toggle("connect")}>Connect your calendar</Button>
            <Button onClick={() => toggle("new")}>New entry</Button>
            <Button onClick={() => { showCalendar(false); openSavedJobs(); }}>Saved jobs</Button>
          </>}
          {connected && <>
            <h3>Coming up</h3>
            {comingUp(calendar.events, now, here, 40).map((e) => <Row key={e.id} title={lineOf(e, here)} />)}
            <h3>Free in the next 5 days</h3>
            {(calendar.cut || calendar.skipped > 0 || calendar.problem || stale) && <p className="k-says">{stale ? "The last read is too old to say. Read again." : "This may be wrong: see above."}</p>}
            {freeSlots(stale ? [] : calendar.events, new Date(now), stale ? 0 : 5, 30, here).map((s) => <Row key={s.start} title={`${new Date(s.start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} to ${new Date(s.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`} />)}
            <p className="k-says">From {calendar.server}. {calendar.readAt ? `Read ${new Date(calendar.readAt).toLocaleString()}.` : "Not read yet."}</p>
            <div className="k-actions">
              <Button busy={busy} onClick={() => void act(() => readCalendar(true))}>Read again</Button>
              <Button quiet danger onClick={() => void act(removeCalendar)}>Remove this calendar</Button>
            </div>
          </>}
        </section>}

        {card === null && !connected && daily.length === 0 && <section className="nl-cal-card">
          <h3>Your days in one place</h3>
          <p className="k-says">Connect your calendar to see your entries here, or say what LiOS should do and when. Jobs that run by themselves stand here too.</p>
          <Button main onClick={() => toggle("connect")}>Connect your calendar</Button>
          <Button onClick={() => input.current?.focus()}>Say a job</Button>
        </section>}
        {card === null && connected && of(chosen).length === 0 && daily.length === 0 && <p className="k-says">{Date.parse(`${chosen}T00:00:00Z`) < calendar.knownFrom || Date.parse(`${chosen}T00:00:00Z`) > calendar.knownTo ? "This day is outside what was read." : "Nothing stands here."}</p>}
        {!(card === "all" && !connected) && <div className="nl-cal-acts">
          <button type="button" aria-expanded={card === "new"} onClick={() => toggle("new")}>New entry</button>
          {!connected && (card !== null || daily.length > 0) && <button type="button" aria-expanded={card === "connect"} onClick={() => toggle("connect")}>Connect your calendar</button>}
        </div>}
      </div>
    </div>
  </Sheet>;
}
