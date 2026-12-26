import { useBarPage } from "../newlook/barPage";
import { useState, useSyncExternalStore } from "react";
import { humanErrorOr } from "../humanError";
import { Button, Field, Notice, Row } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { comingUp, freeSlots, lineOf } from "./entries";
import { saveEntry } from "./make";
import { calendarNow, hearCalendar, readCalendar, removeCalendar, setCalendar, zone } from "./store";
import { calendarOpen, hearCalendarView, showCalendar } from "./view";
import { newLook } from "../newlook/look";
import { NewCalendar } from "../newlook/NewCalendar";

const plain = (e: unknown) => humanErrorOr(e, "That did not work. Try again.");

export function CalendarHost() {
  const open = useSyncExternalStore(hearCalendarView, calendarOpen);
  useBarPage(open ? "Calendar" : null);
  return open ? newLook() ? <NewCalendar /> : <CalendarPage /> : null;
}

function CalendarPage() {
  const calendar = useSyncExternalStore(hearCalendar, calendarNow);
  const [link, setLink] = useState(""), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const [title, setTitle] = useState(""), [day, setDay] = useState(""), [time, setTime] = useState(""), [minutes, setMinutes] = useState("30");
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setWrong(null); try { await work(); } catch (e) { setWrong(plain(e)); } finally { setBusy(false); } };
  const here = zone(), now = Date.now(), start = Date.parse(`${day}T${time}`), length = Number(minutes);
  return <Sheet title="Calendar" size="large" onClose={() => showCalendar(false)} data-testid="calendar">
    {wrong && <Notice kind="error">{wrong}</Notice>}
    {calendar.server === null ? <>
      <p className="k-says">Paste the private address of your calendar. LiOS only reads it. In Google Calendar: Settings, your calendar, "Secret address in iCal format". In Outlook: Settings, Calendar, Shared calendars, Publish, the ICS link. In Apple Calendar: share the calendar as a public calendar and copy its link.</p>
      <p className="k-says">Whoever has this address can read your calendar. It is kept in this computer's password store and is in no backup.</p>
      <Field label="Calendar address" type="password" value={link} onChange={setLink} />
      <Button main busy={busy} disabled={!link.trim()} onClick={() => void act(async () => { await setCalendar(link); setLink(""); })}>Read it</Button>
    </> : <>
      <p className="k-says">From {calendar.server}. {calendar.readAt ? `Read ${new Date(calendar.readAt).toLocaleString()}.` : "Not read yet."}</p>
      {calendar.problem && <Notice kind="warning">{calendar.problem} What you see is from the last good read.</Notice>}
      {calendar.cut && <Notice kind="warning">The repeating entries were too many to read in full, so some are missing.</Notice>}
      {calendar.skipped > 0 && <Notice kind="warning">{calendar.skipped} entries could not be read and are not shown.</Notice>}
      {calendar.unknownZones.length > 0 && <Notice kind="warning">LiOS does not know these time zones, so those entries may stand at the wrong time: {calendar.unknownZones.join(", ")}.</Notice>}
      <div className="k-actions">
        <Button busy={busy} onClick={() => void act(() => readCalendar(true))}>Read again</Button>
        <Button quiet danger onClick={() => void act(removeCalendar)}>Remove this calendar</Button>
      </div>
      <h3>Coming up</h3>
      {comingUp(calendar.events, now, here, 40).map((e) => <Row key={e.id} title={lineOf(e, here)} />)}
      <h3>Free in the next 5 days</h3>
      {(calendar.cut || calendar.skipped > 0 || calendar.problem || now + 5 * 86_400_000 > calendar.knownTo) && <p className="k-says">{now + 5 * 86_400_000 > calendar.knownTo ? "The last read is too old to say. Read again." : "This may be wrong: see above."}</p>}
      {freeSlots(now + 5 * 86_400_000 > calendar.knownTo ? [] : calendar.events, new Date(now), now + 5 * 86_400_000 > calendar.knownTo ? 0 : 5, 30, here).map((s) => <Row key={s.start} title={`${new Date(s.start).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })} to ${new Date(s.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`} />)}
    </>}
    <h3>Make an entry</h3>
    <p className="k-says">LiOS saves a calendar file. Open it to add the entry to your own calendar. Times are yours ({here}).</p>
    <Field label="Title" value={title} onChange={setTitle} />
    <Field label="Day (YYYY-MM-DD)" value={day} onChange={setDay} />
    <Field label="Time (HH:MM)" value={time} onChange={setTime} />
    <Field label="Minutes" value={minutes} onChange={setMinutes} />
    <Button disabled={!title.trim() || !Number.isFinite(start) || !(length > 0)} onClick={() => void act(() => saveEntry({ title: title.trim(), start, end: start + length * 60_000 }))}>Save the file</Button>
  </Sheet>;
}
