// A computer that is in no team yet: start one, or come in with an invitation, in three steps.
import { useEffect, useId, useState, type ReactNode } from "react";
import { Icon } from "./kit/icons.tsx";
import { Tick } from "./kit/parts.tsx";
import { Button, copyText, useAct } from "./parts.tsx";
import type { BackView, StartSource, StartView } from "./source.ts";
import "./start.css";

const STEPS = ["Ask", "Read the numbers", "In"] as const, AT: Partial<Record<StartView["step"], number>> = { asking: 0, unreachable: 0, answer: 0, same_wifi: 0, numbers: 1, entering: 2 };

export function Start({ source, view, given, onGiven }: { source: StartSource; view: StartView; /** An invitation that was pressed as a link. */ given?: string | null; onGiven?: () => void }) {
  const [way, setWay] = useState<"" | "create" | "join" | "back">(""), [name, setName] = useState(""), [team, setTeam] = useState(""), [text, setText] = useState(""), [key, setKey] = useState(""), { run, busy, error, clear } = useAct(), form = useId(), at = AT[view.step];
  const go = (to: typeof way) => { clear(); setWay(to); }, stop = <Button quiet disabled={busy} onClick={() => void run(() => source.stopJoin())}>Stop</Button>;
  /** A link that came while something else stood in the box: it replaces nothing by itself. */
  const [other, setOther] = useState<string | null>(null);
  // It only fills the box: the person writes their name and presses.
  useEffect(() => { if (!given) return; if (text.trim() && text !== given) setOther(given); else setText(given); setWay("join"); onGiven?.(); }, [given]); // eslint-disable-line react-hooks/exhaustive-deps -- once for each invitation
  const you = <label className="field">Your name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoComplete="name" /></label>;
  const send = (says: string, missing: string) => <><div className="t-row"><Button type="submit" main disabled={busy || !!missing} aria-describedby={`${form}-why`}>{says}</Button><Button quiet onClick={() => go("")}>Back</Button></div><p className="mut small" id={`${form}-why`}>{missing}</p></>;
  const wait = (title: string, says: ReactNode) => <><h1>{title}</h1><p className="going" role="status"><i className="k-spin" aria-hidden="true" /><span>{says}</span></p></>;
  return <div className="startpage"><div className="startcard">
    {at !== undefined && "company" in view && <ol className="steps" aria-label={`Coming into ${view.company}`}>{STEPS.map((s, i) => <li key={s} className={i < at ? "done" : i === at ? "now" : ""} aria-current={i === at ? "step" : undefined}><span aria-hidden="true">{i < at ? <Icon name="check" size={12} /> : i + 1}</span>{s}</li>)}</ol>}
    {view.step === "back" ? <Back source={source} view={view} stop={stop} onAgain={() => go("back")} />
    : view.step === "asking" ? <>{wait(`Asking ${view.company} to let you in`, `This computer has said that you are here. Someone from ${view.company} will call you.`)}{stop}</>
    : view.step === "unreachable" ? <>{wait(`${view.company} can't be reached yet`, "The computer that invited you may be off, or one of you is offline. Your invitation is still good, and LiOS keeps trying. You don't need to do anything.")}{stop}</>
    : view.step === "answer" ? <Answer key={view.text} source={source} view={view} stop={stop} />
    : view.step === "same_wifi" ? <><h1>Come in once in the same Wi-Fi</h1><p role="alert">{view.why}</p><p className="mut">Your invitation is still good. Take this computer to one that is in {view.company} already, use the same Wi-Fi there and keep LiOS open. It goes on by itself.</p>{stop}</>
    : view.step === "numbers" ? <><h1>Read these numbers out</h1><p>Someone from {view.company} calls you, or stands beside you. Read them out when they ask. Don't send them in a message.</p><p className="code" aria-label={[...view.numbers].join(" ")}>{view.numbers}</p><p className="mut" role="status">When they have typed them, you are in.</p>{stop}</>
    : view.step === "entering" ? wait("You are in", `Getting everything ${view.company} shares. This can take a moment the first time.`)
    : view.step === "failed" ? <><h1>Not let in</h1><p role="alert">{view.why}</p><Button main onClick={() => { go("join"); void run(() => source.stopJoin()); }}>Try with an invitation again</Button></>
    : way === "create" ? <form onSubmit={(e) => { e.preventDefault(); if (team.trim() && name.trim() && !busy) void run(() => source.create(team, name)); }}><h1>Start a team</h1>
        <label className="field">Name of the team<input value={team} onChange={(e) => setTeam(e.target.value)} placeholder="For example, Nair Furniture" maxLength={80} autoComplete="organization" autoFocus /></label>{you}
        <p className="mut">This computer becomes the main computer: it keeps the work of all in one order. Leave LiOS open while others work: the team rests when it is closed.</p>
        <p className="mut">You then get a rescue key. Keep it outside this computer: if the computer is lost, only that key makes you the owner again. It does not bring the work back by itself. Nobody can make another one.</p>
        {error && <p className="bad" role="alert">{error}</p>}{send("Start the team", !team.trim() && !name.trim() ? "Write both names first." : !team.trim() ? "Write the name of the team first." : !name.trim() ? "Write your name first." : "")}</form>
    : way === "join" ? <form onSubmit={(e) => { e.preventDefault(); if (text.trim() && name.trim() && !busy) void run(() => source.join(text, name)); }}><h1>Come in with an invitation</h1>
        <label className="field">The message you were sent<textarea value={text} onChange={(e) => { setText(e.target.value); clear(); }} rows={6} placeholder="Paste the whole message here" autoFocus spellCheck={false} aria-invalid={!!error} aria-describedby={error ? `${form}-bad` : undefined} /></label>
        {other && <div role="status"><p>You pressed another invitation.</p><Button dense onClick={() => { setText(other); setOther(null); clear(); }}>Use it instead</Button><Button dense quiet onClick={() => setOther(null)}>Keep this one</Button></div>}
        {error && <p className="bad" id={`${form}-bad`} role="alert">{error}</p>}{you}
        <p className="mut">Your colleagues' computers will see your internet address, as in a direct call.</p>
        {send("Ask to come in", !text.trim() ? "Paste the message first." : !name.trim() ? "Write your name first." : "")}</form>
    : way === "back" ? <form onSubmit={(e) => { e.preventDefault(); if (text.trim() && key.trim() && !busy) void run(async () => { await source.comeBack!(text, key); setKey(""); }); }}><h1>Come back with your rescue key</h1>
        <p>For the owner of a team whose computer is lost or broken. Ask any colleague: in LiOS, under People, they choose your name, then the button to help you back in, and send you the message.</p>
        <label className="field">The message from your colleague<textarea value={text} onChange={(e) => { setText(e.target.value); clear(); }} rows={5} placeholder="Paste the whole message here" autoFocus spellCheck={false} /></label>
        <label className="field">Your rescue key<textarea value={key} onChange={(e) => { setKey(e.target.value); clear(); }} rows={4} placeholder="It begins with lios-rescue1" spellCheck={false} autoComplete="off" /></label>
        {error && <p className="bad" role="alert">{error}</p>}<p className="mut">Nobody ever needs to see this key. Don't send it to anybody, also not to a colleague.</p>
        {send("Come back", !text.trim() ? "Paste the message first." : !key.trim() ? "Then your rescue key." : "")}</form>
    : <><span className="start-mark" aria-hidden="true"><Icon name="team" size={24} /></span><h1>Work together in LiOS</h1><p>Messages and tasks for your team. What you write stays on the computers of your team. Only to find each other, LiOS asks its own server for this computer's internet address.</p>
        <div className="ways"><Button className="way" onClick={() => go("create")}><b>Start a team</b><span className="mut">You are the first one and invite the others.</span></Button><Button className="way" onClick={() => go("join")}><b>I have an invitation</b><span className="mut">Someone sent you a message to paste here.</span></Button></div>
        {source.comeBack && <Button quiet onClick={() => { setText(""); go("back"); }}>I am the owner of a team, and my computer is gone</Button>}</>
  }</div></div>;
}

/** Neither computer could reach the other: this text, pasted there, lets both call at once. */
function Answer({ source, view, stop }: { source: StartSource; view: Extract<StartView, { step: "answer" }>; stop: ReactNode }) {
  const [copied, setCopied] = useState(false), { run, busy, error } = useAct(), to = view.from ?? "the person who invited you";
  if (view.over) return <><h1>This answer is too old now</h1><p>An answer is good for one hour. Make a new one and send it back to {to}.</p>{error && <p className="bad" role="alert">{error}</p>}<Button main disabled={busy} onClick={() => void run(() => source.newAnswer())}>Make a new one</Button>{stop}</>;
  return <><h1>One more step</h1><p>{view.crowded ? "Others are asking with this invitation too, so there is no place for you right now. Send this back" : `This computer can't reach ${view.company} directly yet. Send this back`} to {to}.</p>
    {view.renewed && <p role="status">Your internet connection has changed, so this is a new answer. Send it even if you sent one before: the old one no longer works.</p>}
    <textarea className="invite" readOnly value={view.text} rows={5} aria-label={`Answer for ${to}`} onFocus={(e) => e.target.select()} />
    {error && <p className="bad" role="alert">{error}</p>}
    <Button main disabled={busy} onClick={() => void run(async () => { await copyText(view.text); setCopied(true); })}>{copied ? "Copied" : "Copy the answer"}</Button>
    <p className="going" role="status"><i className="k-spin" aria-hidden="true" /><span>It is good for one hour. Keep LiOS open. It goes on by itself when {view.from ?? "they"} {view.from ? "has" : "have"} pasted it.</span></p>
    {view.slow && <p role="status">Has {to} pasted it already? Then these two networks don't let your computers call each other. Come in once in the same Wi-Fi.</p>}{stop}</>;
}

/** The owner on the way back. Everybody is asked about: whoever had the lost computer may have added somebody, and whoever gave the message may show an old state of the team. */
function Back({ source, view, stop, onAgain }: { source: StartSource; view: BackView; stop: ReactNode; onAgain: () => void }) {
  const [not, setNot] = useState<string[]>([]), { run, busy, error } = useAct(), people = view.people ?? [], bad = error && <p className="bad" role="alert">{error}</p>;
  if (view.state === "wrong key") return <><h1>This is not the rescue key of {view.company}</h1><p role="alert">It may belong to another team, or it was replaced by a newer one. Nothing was changed.</p>{bad}<Button main disabled={busy} onClick={() => { onAgain(); void run(() => source.stopJoin()); }}>Try again</Button></>;
  if (view.state === "asking") return <><h1>Reaching {view.company}</h1><p className="going" role="status"><i className="k-spin" aria-hidden="true" /><span>Your colleague's LiOS has to be open. This computer fetches what your team has, then it goes on.</span></p><p className="mut">If this takes long, use the same Wi-Fi as your colleague once.</p>{stop}</>;
  if (view.state === "finishing") return <><h1>Making this your computer again</h1><p className="going" role="status"><i className="k-spin" aria-hidden="true" /><span>Leave LiOS open for a moment.</span></p></>;
  return <><h1>{people.length ? "Who is in your team?" : `Come back into ${view.company}`}</h1>
    {people.length > 0 && <><p>{view.through ? <>This is the team as {view.through}'s computer knows it. </> : ""}Take the tick away from everybody who has left, who was taken out, or whom you don't know{view.through ? <>, also from {view.through}</> : ""}.</p>
      <ul className="ticks">{people.map((p) => <li key={p.id}><Tick on={!not.includes(p.id)} onChange={(on) => setNot(on ? not.filter((x) => x !== p.id) : [...not, p.id])}><bdi>{p.name || "Somebody without a name"}</bdi>{p.lately && <span className="mut"> (let in by the computer you lost)</span>}{p.computers ? <span className="mut"> {p.computers === 1 ? "(another computer of theirs)" : `(${p.computers} more computers of theirs)`}</span> : null}</Tick></li>)}</ul>
      {not.length > 0 && <p role="status">Whoever is not ticked is out from now on. You can invite them again later.</p>}</>}
    <p>This computer becomes yours and the main computer of the team. The lost one is locked out: it gets nothing new. What it has already stays on it.</p>{bad}
    <Button main disabled={busy} onClick={() => void run(() => source.backIn!(...people.filter((p) => !not.includes(p.id)).map((p) => p.id)))}>Come back</Button>{stop}</>;
}
