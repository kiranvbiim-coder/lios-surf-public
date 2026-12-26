import { useBarPage } from "../newlook/barPage";
import { newLook } from "../newlook/look";
import { useEffect, useState, useSyncExternalStore } from "react";
import { quiet } from "../failed";
import { humanErrorOr } from "../humanError";
import { showScreen } from "../screens/contract";
import { AskFirst } from "../kit/AskFirst";
import { Bar as Meter, Button, Notice, Row, State } from "../kit/parts";
import { Select } from "../kit/Select";
import { Sheet } from "../kit/Sheet";
import { deleteRecording, fetchLanguage, hearRecording, lookAtRecordings, makeWords, moreTime, playRecording, readWords, recordingsNow, startRecording, stopRecording, stopWords, useRecordings, wordsWays, type Kept, type Ways, type Words } from "./store";
import { answer, CHECK, clock, partOf, said, stamped, type Shown } from "./said";
import { hearRecordingsView, recordingsOpen, showRecordings } from "./view";
import "./recordings.css";

const plain = (e: unknown) => humanErrorOr(e, "That did not work. Try again.");
const named = (language: string) => new Intl.DisplayNames(["en"], { type: "language" }).of(language) ?? language;
/** The one recording whose words are open on the page. */
let shown: Shown | null = null;

/** The mark and Stop, over every page while a recording runs. */
function Bar() {
  const { running, heard } = useRecordings(), [now, setNow] = useState(Date.now());
  useEffect(() => { if (!running) return; setNow(Date.now()); const id = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(id); }, [running]);
  if (!running) return null;
  const left = running.since + running.lengthMs - now;
  return <div className="recording-bar" role="status">
    <span className="recording-dot" aria-hidden="true" />Recording {clock(now - running.since)}
    {heard?.silent ? <span role="alert">No sound is coming in. Check the microphone.</span> : heard && <Meter compact label="Sound" left={heard.level} says="" />}
    {left < 5 * 60_000 && <><span>Stops in {clock(left)}.</span><Button dense onClick={() => void moreTime()}>30 more minutes</Button></>}
    <Button dense danger onClick={() => void stopRecording()}>Stop</Button>
  </div>;
}

/** One recording: play it, make its words, read them, delete the sound or all of it. */
function One({ k, ways, language, making, make, act }: { k: Kept; ways: Ways; language: string; making: string | null; make: (name: string) => void; act: (work: () => Promise<unknown>) => void }) {
  const [words, setWords] = useState<Words | null>(null), [asked, setAsked] = useState(false);
  const sound = k.bytes > 0, mine = making === k.name;
  // What is open here is what the AI may read; closed, or the page left, it no longer is.
  useEffect(() => { if (!words) return; const open = { name: k.name, words }; shown = open; return () => { if (shown === open) shown = null; }; }, [words]);
  // Just made: the words are shown, and whether the sound stays is asked, deleting it first.
  useEffect(() => { if (k.words && asked) act(async () => setWords(await readWords(k.name))); }, [k.words, asked]);
  const press = () => { setAsked(true); make(k.name); };
  return <>
    <Row title={said(k)} says={sound ? `${Math.ceil(k.bytes / 1_000_000)} MB` : "The sound is deleted; the words are kept."}>
      {sound && <Button dense onClick={() => act(() => playRecording(k.name))}>Play</Button>}
      {mine && <><span className="k-says">Making the words…</span><Button dense onClick={() => act(stopWords)}>Stop</Button></>}
      {!mine && sound && !k.words && language && (ways.installed.includes(language)
        ? <Button dense disabled={!!making} onClick={press}>Turn into words</Button>
        : <AskFirst quiet label="Turn into words" question={`Your Mac first fetches ${named(language)} from Apple, once. LiOS downloads nothing; the size is not known.`} yes="Fetch and go on" no="Not now" onYes={press} />)}
      {k.words && <Button dense onClick={() => (words ? (setWords(null), setAsked(false)) : act(async () => setWords(await readWords(k.name))))}>{words ? "Hide words" : "Show words"}</Button>}
      <AskFirst quiet label="Delete" question={k.words ? "Delete the recording and its words for good? They do not go to the bin." : "Delete it for good? It does not go to the bin."} yes="Delete" no="Keep it" onYes={() => act(() => deleteRecording(k.name))} />
    </Row>
    {words && <div className="recording-words">
      {asked && sound && <Notice kind="quiet" actions={<><Button main dense onClick={() => { setAsked(false); act(() => deleteRecording(k.name, true)); }}>Delete the sound</Button><Button dense onClick={() => setAsked(false)}>Keep the sound</Button></>}>The words are kept. Keep the sound too?</Notice>}
      <p className="k-says">{CHECK}</p>
      <pre tabIndex={0}>{words.lines.length ? stamped(words) : "No words were heard."}</pre>
    </div>}
  </>;
}

function Page() {
  const { running, kept, ended } = useRecordings();
  const [minutes, setMinutes] = useState("60"), [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setWrong(null); try { await work(); } catch (e) { setWrong(plain(e)); } finally { setBusy(false); } };
  const [read, setRead] = useState(false);
  const [ways, setWays] = useState<Ways>({ languages: [], installed: [] }), [language, setLanguage] = useState(""), [making, setMaking] = useState<string | null>(null);
  useEffect(() => {
    void act(lookAtRecordings).then(() => setRead(true));
    void wordsWays().then((found) => { setWays(found); setLanguage(found.installed.includes("en-IN") ? "en-IN" : found.installed[0] ?? found.languages[0] ?? ""); }).catch(quiet("none: the page says so"));
  }, []);
  const make = async (name: string) => {
    setMaking(name); setWrong(null);
    try {
      if (!ways.installed.includes(language)) { await fetchLanguage(language); setWays(await wordsWays()); }
      await makeWords(name, language);
    } catch (e) { setWrong(plain(e)); } finally { setMaking(null); }
  };
  return <Sheet title="Recordings" size="large" onClose={() => showRecordings(false)} data-testid="recordings">
    {wrong && <Notice kind="error">{wrong}</Notice>}
    {ended && <Notice kind="quiet">{ended}</Notice>}
    <p className="k-says">Only this computer's microphone is recorded: with headphones, the others are not in it. Tell the others before you start. Recordings are in no backup of LiOS; the computer's own backup takes them along. {ways.languages.length ? "Words are made on this computer by the Mac's own recogniser." : "Turning them into words is not there yet on this computer."}</p>
    <div className="k-actions">
      {newLook() && <span className="said-beside" aria-hidden="true" data-added="">Stops after</span>}
      <Select label="Stops after" value={minutes} onChange={setMinutes} choices={[{ id: "15", label: "15 minutes" }, { id: "30", label: "30 minutes" }, { id: "60", label: "1 hour" }, { id: "120", label: "2 hours" }]} />
      <Button main busy={busy} disabled={!!running} onClick={() => void act(() => startRecording(Number(minutes)))}>{running ? "Recording" : "Start recording"}</Button>
    </div>
    {newLook() && ways.languages.length > 0 && kept.length > 0 && <span className="said-beside" aria-hidden="true" data-added="">Language of the words</span>}
    {ways.languages.length > 0 && kept.length > 0 && <Select label="Language of the words" value={language} onChange={setLanguage} choices={ways.languages.map((id) => ({ id, label: ways.installed.includes(id) ? named(id) : `${named(id)} (not on this Mac yet)` }))} />}
    {kept.length === 0 && (read ? <State kind="empty" title="No recordings yet" /> : <State kind="loading" title="Reading your recordings" />)}
    {kept.map((k) => <One key={k.name} k={k} ways={ways} language={language} making={making} make={(name) => void make(name)} act={(work) => void act(work)} />)}
  </Sheet>;
}

export function RecordingsHost() {
  const open = useSyncExternalStore(hearRecordingsView, recordingsOpen);
  useBarPage(open ? "Recordings" : null);
  // The AI may know which recordings there are, never start, stop, play or delete one (M1), and reads the words only of the one that is open.
  useEffect(() => {
    hearRecording();
    return showScreen({ id: "recording", title: "Recordings", outside: "a meeting", actions: [{
      name: "words_part", label: "Read further", description: "Gives a further part of the words of the recording that the person has open on the page, when they are longer than one part.",
      inputs: { part: { type: "number", description: "Which part, from 2 on." } }, required: ["part"], changes: false, undo: false,
      run: async (input) => { if (!shown) throw new Error("No words are open on the page."); return { said: partOf(shown.words, Number(input.part)) }; },
    }], read: async () => answer(!!recordingsNow().running, recordingsNow().kept, shown) });
  }, []);
  return <><Bar />{open && <Page />}</>;
}
