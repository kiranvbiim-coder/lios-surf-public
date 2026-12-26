// Mail: connect with an app password, read, draft, and send by the person's press on a card that shows exactly what goes out.
import { useEffect, useState } from "react";
import { humanErrorOr } from "../humanError";
import { Button, DataList, DataRow, Field, Notice, Row, State, TextArea } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import { useBarPage } from "../newlook/barPage";
import type { Mail, MailHead } from "./source";
import { connectMail, type Draft, EMPTY, listMail, mailBlocked, type Outgoing, outgoing, readMail, removeMail, replyTo, sendMail, setDraft, showMail, unusual, useMail } from "./store";
import { quiet } from "../failed";
import { forgetMail } from "../day/store";
import "./mail.css";

const plain = (e: unknown) => humanErrorOr(String(e).replace(/^Error: /, ""), "That did not work. Try again.");
const stamp = (iso: string) => (iso ? new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "");

export function MailHost() {
  const { open } = useMail();
  useBarPage(open ? "Mail" : null);
  return open ? <Sheet title="Mail" size="large" onClose={() => showMail(false)} data-testid="mail"><MailPage /></Sheet> : null;
}

function Connect() {
  const [address, setAddress] = useState(""), [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null);
  const connect = () => {
    const key = password;
    setPassword(""); // it is passed on once and not kept in the window
    setBusy(true); setWrong(null);
    void connectMail(address, key).catch((e) => setWrong(plain(e))).finally(() => setBusy(false));
  };
  return <div className="k-stack">
    <p className="k-says">Gmail and Google work accounts. In your Google account, switch on 2-Step Verification, then make an app password (search "App passwords") and paste its 16 letters here. It stays in this computer's password store. It opens your whole mailbox; LiOS only reads, and sends what you press Send on. Remove it here or in your Google account at any time.</p>
    <p className="k-says">What LiOS reads of a mail goes to your AI provider, like the rest of a chat.</p>
    {wrong && <Notice kind="error">{wrong}</Notice>}
    <Field label="Mail address" value={address} onChange={setAddress} />
    <Field label="App password" type="password" value={password} onChange={setPassword} />
    <div className="k-actions"><Button main busy={busy} onClick={connect}>Connect</Button></div>
  </div>;
}

/** The one yes: what is shown here is what is sent, to the letter. */
function Card({ from, mail, onBack, onSent }: { from: string; mail: Outgoing; onBack: () => void; onSent: () => void }) {
  const [busy, setBusy] = useState(false), [wrong, setWrong] = useState<string | null>(null), [armed, setArmed] = useState(false);
  useEffect(() => { const t = setTimeout(() => setArmed(true), 700); return () => clearTimeout(t); }, []);
  // Dead while the AI may use the mouse: the press would not be surely the person's. The host refuses it too.
  const [blocked, setBlocked] = useState<string | null>(null);
  useEffect(() => {
    let here = true;
    const look = () => void mailBlocked().then((why) => { if (here) setBlocked(why); }, quiet("the host asks again before it sends"));
    look();
    const t = setInterval(look, 1500);
    return () => { here = false; clearInterval(t); };
  }, []);
  const send = () => { if (!armed || busy || blocked) return; setBusy(true); setWrong(null); void sendMail(from, mail).then(onSent, (e) => { setWrong(plain(e)); setBusy(false); }); };
  return <div className="k-stack" data-testid="mail-card">
    <h3>Send this mail?</h3>
    {wrong && <Notice kind="error">{wrong}</Notice>}
    {blocked && <Notice kind="error">{blocked}</Notice>}
    {[...mail.to, ...mail.cc, ...mail.bcc].map(unusual).filter(Boolean).map((words) => <Notice key={words} kind="error">{words}</Notice>)}
    <DataList label="Who it goes to and what about">
      <DataRow name="From" value={from} />
      <DataRow name="To" value={mail.to.join(", ") || "nobody"} />
      {mail.cc.length > 0 && <DataRow name="Copy to" value={mail.cc.join(", ")} />}
      {mail.bcc.length > 0 && <DataRow name="Hidden copy to" value={mail.bcc.join(", ")} />}
      <DataRow name="Subject" value={mail.subject || "(none)"} />
    </DataList>
    <p className="mail-text">{mail.text}</p>
    <div className="k-actions"><Button main busy={busy} disabled={!!blocked} onClick={send}>Send this mail</Button><Button quiet onClick={onBack}>Change it</Button></div>
  </div>;
}

function Write({ from, draft, onSent }: { from: string; draft: Draft; onSent: (words: string) => void }) {
  const [card, setCard] = useState<Outgoing | null>(null);
  const change = (part: Partial<Draft>) => setDraft({ ...draft, ...part, by: "person" });
  if (card) return <Card from={from} mail={card} onBack={() => setCard(null)} onSent={() => { forgetMail(); setDraft(null); onSent(`Sent to ${[...card.to, ...card.cc, ...card.bcc].join(", ")}.`); }} />;
  return <div className="k-stack" data-testid="mail-draft">
    <p className="k-lead">{draft.by === "ai" ? "The AI wrote this draft. " : ""}Nothing is sent until you press Send on the next card.</p>
    <Field label="To" value={draft.to} onChange={(to) => change({ to })} />
    <Field label="Copy to" value={draft.cc} onChange={(cc) => change({ cc })} />
    <Field label="Hidden copy to" value={draft.bcc} onChange={(bcc) => change({ bcc })} />
    <Field label="Subject" value={draft.subject} onChange={(subject) => change({ subject })} />
    <TextArea label="Text" rows={10} value={draft.text} onChange={(text) => change({ text })} />
    <div className="k-actions"><Button ink onClick={() => setCard(outgoing(draft))}>Send…</Button><Button quiet onClick={() => setDraft(null)}>Discard</Button></div>
  </div>;
}

function Message({ id, onBack }: { id: string; onBack: () => void }) {
  const [mail, setMail] = useState<Mail | null>(null), [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => { let here = true; readMail(id).then((m) => { if (here) setMail(m); }, (e) => { if (here) setWrong(plain(e)); }); return () => { here = false; }; }, [id]);
  return <div className="k-stack">
    <div className="k-actions"><Button quiet icon="arrowLeft" onClick={onBack}>All mail</Button></div>
    {wrong && <State kind="error" title="The mail could not be read" says={wrong} />}
    {!wrong && !mail && <State kind="loading" title="Reading the mail" />}
    {mail && <>
      <h3>{mail.subject}</h3>
      <DataList label="Sender and receivers">
        <DataRow name="From" value={`${mail.from.name} <${mail.from.address}>`} />
        {mail.replyTo && <DataRow name="Answers go to" value={mail.replyTo.address} />}
        <DataRow name="To" value={mail.to.map((p) => p.address).join(", ")} />
        {mail.cc.length > 0 && <DataRow name="Copy to" value={mail.cc.map((p) => p.address).join(", ")} />}
        <DataRow name="Date" value={stamp(mail.date)} />
      </DataList>
      <p className="mail-text">{mail.text}</p>
      <div className="k-actions"><Button ink icon="pencil" onClick={() => setDraft(replyTo(mail))}>Reply</Button></div>
    </>}
  </div>;
}

export function MailPage() {
  const { address, draft, wanted } = useMail();
  const [at, setAt] = useState<string | null>(wanted ?? null), [words, setWords] = useState(""), [asked, setAsked] = useState(0), [said, setSaid] = useState<string | null>(null);
  const [list, setList] = useState<MailHead[] | null>(null), [wrong, setWrong] = useState<string | null>(null);
  useEffect(() => {
    if (!address) return;
    let here = true;
    setList(null); setWrong(null);
    listMail(words).then((l) => { if (here) setList(l); }, (e) => { if (here) setWrong(plain(e)); });
    return () => { here = false; };
  }, [address, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  if (address === undefined) return <State kind="loading" title="Looking for your mail" />;
  if (address === null) return <Connect />;
  if (draft) return <Write from={address} draft={draft} onSent={(sent) => { setSaid(sent); setAt(null); }} />;
  if (at) return <Message key={at} id={at} onBack={() => setAt(null)} />;
  return <div className="k-stack">
    <p className="k-says">{address}. LiOS only reads until you press Send. Attachments cannot be opened or sent here yet.</p>
    {said && <Notice>{said}</Notice>}
    <div className="k-actions">
      <Field label="Search" labelHidden value={words} onChange={setWords} placeholder="Words in a mail" onKeyDown={(e) => { if (e.key === "Enter") setAsked(asked + 1); }} />
      <Button onClick={() => setAsked(asked + 1)}>Search</Button>
      <Button ink icon="pencil" onClick={() => { setSaid(null); setDraft(EMPTY); }}>New mail</Button>
      <Button quiet onClick={() => void removeMail().catch((e) => setWrong(plain(e)))}>Remove the account</Button>
    </div>
    {wrong && <Notice kind="error">{wrong}</Notice>}
    {!wrong && !list && <State kind="loading" title="Reading your mail" rows={3} />}
    {list && !list.length && <State kind="empty" title="No mail" />}
    {list?.map((m) => <Row key={m.id} title={m.subject} says={`${m.from.name || m.from.address} · ${stamp(m.date)}`}><Button dense aria-label={`Open ${m.subject}`} onClick={() => setAt(m.id)}>Open</Button></Row>)}
  </div>;
}
