import { useEffect, useState, useSyncExternalStore } from "react";
import { calendarNow, hearCalendar, readCalendar, zone } from "../calendar/store";
import { showCalendar } from "../calendar/view";
import { quiet } from "../failed";
import { allJobs, hearJobs, jobsNow } from "../jobs/store";
import { openSavedJobs, runAgain } from "../jobs/view";
import { Button, Notice, Tick } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { localDate } from "../mail/freeTime";
import { readMailState, showMail, useMail } from "../mail/store";
import { useBarPage } from "../newlook/barPage";
import { wish } from "../shell/wish";
import { addNote, jobRuns, lookAtMail, noAnswerNeeded, type RunNote, showMyDay, tickEntry, tickNote, useDay } from "./store";
import { answer, didRows, todays } from "./words";
import "./day.css";

/** A chat that waits for the person, or one that ended while they looked elsewhere. */
export interface DayChat { id: string; title: string; says: string; go: () => void }
export interface DayHost { asks: DayChat[]; ended: (DayChat & { chat: string; wrong: boolean })[]; /** The chat of a saved job's run: it lies in the job's folder. Null where that folder is not in the list. */ openChat: (job: string, chat: string) => (() => void) | null }

export function MyDayHost(host: DayHost) {
  const { open } = useDay();
  useBarPage(open ? "My day" : null);
  return open ? <MyDay {...host} /> : null;
}

/** So many mails stand at first, so that the notes stay in sight. */
const MAIL_FIRST = 6;
const said = (at: number, how: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", how).format(at);
/** Whatever leads away shuts the page first. */
const leave = (then: () => void) => () => { showMyDay(false); then(); };

function MyDay({ asks, ended, openChat }: DayHost) {
  const day = useDay(), mail = useMail(), calendar = useSyncExternalStore(hearCalendar, calendarNow), jobs = useSyncExternalStore(hearJobs, jobsNow);
  const [runs, setRuns] = useState<RunNote[]>([]), [runsWrong, setRunsWrong] = useState(false);
  const [note, setNote] = useState(""), [noteWrong, setNoteWrong] = useState<string | null>(null), [words, setWords] = useState("");
  const [allMail, setAllMail] = useState(false);
  const [now, setNow] = useState(Date.now);
  const here = zone(), today = localDate(now, here);
  useEffect(() => {
    void allJobs().catch(quiet("the saved jobs' own page says why they cannot be read"));
    void readCalendar().catch(quiet("the calendar's line says it could not be read"));
    void readMailState().catch(quiet("without it no mail is shown"));
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  // Read again when a job's line changes.
  useEffect(() => { void jobRuns().then((r) => { setRuns(r); setRunsWrong(false); }, () => setRunsWrong(true)); }, [jobs]);
  useEffect(() => { if (mail.address) void lookAtMail(mail.address); }, [mail.address]);

  const connected = calendar.server !== null, timed = connected ? todays(calendar.events, now, here) : [];
  const ticked = day.tickedDay === today ? day.ticked : [];
  const looked = day.mailFor === mail.address;
  const waiting = mail.address && looked ? (day.mail ?? []).filter((m) => !day.noAnswer.includes(m.messageId)) : [];
  const jobRowsNow = didRows(runs, new Map(jobs.map((j) => [j.id, j.title])), now, here);
  const inLog = new Set(runs.map((r) => r.chat));
  const chats = ended.filter((c) => !inLog.has(c.chat));
  const blind = !connected && !mail.address;
  const sentence = answer({ asking: asks.length > 0, next: timed.find((t) => !ticked.includes(t.id)), left: waiting.length + day.notes.length, blind });
  const openMail = (id: string) => leave(() => showMail(true, id));

  return (
    <Sheet title="My day" size="large" onClose={() => showMyDay(false)} data-testid="myday"
      head={<header className="md-top"><button type="button" aria-label="Close" onClick={() => showMyDay(false)}>✕</button></header>}>
      <div className="md">
        <div className="md-title">
          <p>My day</p>
          <h1>{said(now, { weekday: "long" })}<span>{said(now, { day: "numeric", month: "long" })}</span></h1>
          <h2 aria-live="polite">{sentence}</h2>
        </div>
        <section className="md-card" aria-label="Yours to do">
          <h3>Yours to do</h3>
          <div className="md-scroll">
            {blind && <div className="md-empty">
              <p>Connect your calendar or your mail, and what waits for you stands here. LiOS only reads them.</p>
              <span><Button ink onClick={leave(() => showCalendar())}>Connect calendar</Button><Button quiet onClick={leave(() => showMail())}>Connect mail</Button></span>
            </div>}
            {asks.length > 0 && <><h4>Stopped until you answer</h4><ul>{asks.map((a) => <li key={a.id} className="md-row" data-first>
              <span className="md-nobox" /><span className="md-when">LiOS is waiting</span>
              <span className="md-what"><b>{a.title}</b><small>{a.says}</small></span>
              <Button dense main onClick={leave(a.go)}>Answer</Button>
            </li>)}</ul></>}
            {connected && (calendar.problem || calendar.cut || calendar.skipped > 0) && <Notice kind="warning">{calendar.problem ? `The calendar could not be read just now (${calendar.problem}). This is from the last good read.` : "Some calendar entries could not be read and are missing."}</Notice>}
            {timed.length > 0 && <><h4>Today</h4><ul>{timed.map((t) => <li key={t.id} className="md-row" data-done={ticked.includes(t.id) || undefined}>
              <Tick on={ticked.includes(t.id)} onChange={() => tickEntry(t.id, today)}><span className="sr-only">Done: {t.title}</span></Tick>
              <span className="md-when">{t.when}</span>
              <span className="md-what"><b>{t.title}</b><small>{t.says}</small></span>
              <Button dense onClick={leave(() => showCalendar())}>Calendar</Button>
            </li>)}</ul></>}
            {mail.address && (day.mailWrong || !looked || day.mail === null || waiting.length > 0) && <><h4>Mail with no answer from you yet</h4>
              {day.mailWrong ? <div className="md-empty"><p>{day.mailWrong}</p><span><Button dense onClick={() => void lookAtMail(mail.address!, true)}>Try again</Button></span></div>
                : !looked || day.mail === null ? <p className="md-empty">Looking at your mail…</p>
                : <ul>{(allMail ? waiting : waiting.slice(0, MAIL_FIRST)).map((m) => <li key={m.messageId} className="md-row">
                  <span className="md-nobox" /><span className="md-when">{said(Date.parse(m.date) || now, { day: "numeric", month: "short" })}</span>
                  <span className="md-what"><b>{m.from.name || m.from.address}: {m.subject}</b><small>No answer from you yet · <button type="button" className="md-link" onClick={() => noAnswerNeeded(m)}>No answer needed</button></small></span>
                  <Button dense onClick={openMail(m.id)}>Open mail</Button>
                </li>)}</ul>}
              {!allMail && !day.mailWrong && waiting.length > MAIL_FIRST && <Button dense quiet onClick={() => setAllMail(true)}>Show all ({waiting.length})</Button>}</>}
            <h4>Notes to myself</h4>
            <ul>{day.notes.map((n) => <li key={n.id} className="md-row">
              <Tick on={false} onChange={() => tickNote(n.id)}><span className="sr-only">Done: {n.text}</span></Tick>
              <span className="md-when" />
              <span className="md-what"><b>{n.text}</b><small>{n.by === "ai" ? "Written by LiOS" : "Your note"}</small></span>
            </li>)}</ul>
          </div>
          <form className="md-note" onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            try { addNote(note); setNote(""); setNoteWrong(null); } catch (cause) { setNoteWrong(cause instanceof Error ? cause.message : String(cause)); }
          }}>
            <input value={note} onChange={(e) => { setNote(e.target.value); setNoteWrong(null); }} aria-label="Write a note to yourself" placeholder="Write it down, press Enter" maxLength={500} />
            {noteWrong && <p className="k-wrong" role="alert">{noteWrong}</p>}
          </form>
        </section>
        <section className="md-card" data-did="" aria-label="LiOS did for you">
          <h3>LiOS did for you</h3>
          <div className="md-scroll">
            {runsWrong && <Notice kind="warning">What your saved jobs did could not be read just now.</Notice>}
            {!runsWrong && jobRowsNow.length === 0 && chats.length === 0 && <div className="md-empty">
              <p>Nothing yet. A saved job with a time does its work by itself and reports here.</p>
              <span><Button ink onClick={leave(openSavedJobs)}>Set a time for a job</Button></span>
            </div>}
            <ul>
              {jobRowsNow.map((d) => {
                const open = d.chat ? openChat(d.job, d.chat) : null;
                return <li key={d.key} className="md-row" data-wrong={d.wrong || undefined}>
                  <i aria-hidden="true">{d.wrong ? "!" : "✓"}</i>
                  <span className="md-when">{d.when}</span>
                  <span className="md-what"><b>{d.title}</b><small>{d.says}</small></span>
                  {d.act === "run" ? <Button dense quiet onClick={leave(() => runAgain(d.job))}>Run it now</Button> : d.act === "chat" && open ? <Button dense quiet onClick={leave(open)}>Open the chat</Button> : null}
                </li>;
              })}
              {chats.map((c) => <li key={c.id} className="md-row" data-wrong={c.wrong || undefined}>
                <i aria-hidden="true">{c.wrong ? "!" : "✓"}</i>
                <span className="md-when" />
                <span className="md-what"><b>{c.title}</b><small>{c.says}</small></span>
                <Button dense quiet onClick={leave(c.go)}>Check it</Button>
              </li>)}
            </ul>
          </div>
        </section>
        <div className="md-foot">
          <p role="status">{day.undo && <>{day.undo.what} <button type="button" className="md-link" onClick={day.undo.back}>Undo</button></>}</p>
          <form className="nl-say" onSubmit={(e) => { e.preventDefault(); if (!words.trim()) return; showMyDay(false); wish("in-box", words.trim()); }}>
            <input value={words} onChange={(e) => setWords(e.target.value)} aria-label="Say what you want done" placeholder="Say what you want done today — it goes into your message" />
            <button type="submit" aria-label="Put in message" title="Put in message. Nothing is sent." disabled={!words.trim()}>↑</button>
          </form>
        </div>
      </div>
    </Sheet>
  );
}
