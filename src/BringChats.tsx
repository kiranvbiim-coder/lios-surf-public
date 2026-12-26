import { useEffect, useRef, useState } from "react";
import { brand } from "./brand";
import { bringChat, type OtherChat, otherChats, otherPrograms } from "./ipc";
import { Button, Field, Notice, Row, State } from "./kit/parts";
import { Asks } from "./pageParts";
import { chatTime } from "./sidebarGroups";

/** The programs whose chats can be read here. `terminal`: the AI program of this app, used by itself in a terminal. */
const NAMES: Record<string, string> = { claude: "Claude Code", codex: "Codex", antigravity: "Antigravity", terminal: "The AI program in your terminal" };
const SHOWN = 40;

/** Chats of other AI programs on this computer: looked for when asked, one is copied into the open folder, theirs stay as they are. */
export function BringChats({ projectId, folder, onOpen, onBrought }: { projectId: string; folder: string; onOpen: (id: string) => void; onBrought: () => void }) {
  const [there, setThere] = useState<string[] | null>(null), [problem, setProblem] = useState<string | null>(null);
  const [from, setFrom] = useState<string | null>(null), [list, setList] = useState<{ chats: OtherChat[]; more: boolean } | null>(null), [find, setFind] = useState(""), [most, setMost] = useState(SHOWN);
  const [asking, setAsking] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null), [done, setDone] = useState<Record<string, string>>({});
  const asked = useRef<string | null>(null), said = (e: unknown) => setProblem(String(e).replace(/^Error: /, ""));
  useEffect(() => { void otherPrograms().then(setThere, said); }, []);
  const look = (source: string) => {
    asked.current = source; setAsking(null); setFrom(source); setList(null); setProblem(null); setFind(""); setMost(SHOWN);
    void otherChats(source).then((l) => { if (asked.current === source) setList(l); }, (e) => { if (asked.current === source) { said(e); setFrom(null); } });
  };
  const bring = async (chat: OtherChat) => {
    setAsking(null); setBusy(chat.id); setProblem(null);
    try { const id = await bringChat(projectId, from!, chat.id); setDone((d) => ({ ...d, [chat.id]: id })); onBrought(); } catch (e) { said(e); } finally { setBusy(null); }
  };
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), fits = (list?.chats ?? []).filter((c) => words.every((w) => `${c.title} ${c.folder}`.toLowerCase().includes(w)));
  return (
    <div className="k-stack" data-added="" data-testid="bring-chats">
      <p className="k-lead">Go on here with a chat you began in another AI program on this computer. It is copied into the folder {folder}; the other program keeps its own, and nothing in it is changed.</p>
      {there === null && !problem && <State kind="loading" title="Looking which programs there are…" rows={2} />}
      {there?.length === 0 && <State kind="empty" title="No other program was found" says={`Looked for: ${Object.values(NAMES).join(", ")}.`} />}
      {(there ?? []).map((source) => <Row key={source} title={NAMES[source] ?? source}><Button dense aria-label={`Show its chats: ${NAMES[source] ?? source}`} aria-pressed={from === source} busy={from === source && list === null} onClick={() => look(source)}>Show its chats</Button></Row>)}
      {problem && <Notice kind="error">{problem}</Notice>}
      {from && list && <section className="k-stack" aria-label={`Chats of ${NAMES[from] ?? from}`}>
        {list.chats.length === 0 ? <State kind="empty" title="It has no chats" /> : <>
          <Field label="Find a chat" labelHidden placeholder="Find a chat" value={find} onChange={(v) => { setFind(v); setMost(SHOWN); }} />
          <p className="k-says" role="status">{fits.length === list.chats.length ? `${fits.length} chat${fits.length === 1 ? "" : "s"}` : `${fits.length} of ${list.chats.length} chats`} of {NAMES[from] ?? from}{list.more ? ", the newest" : ""}.</p>
          {fits.slice(0, most).map((c) => <div key={c.id} className="setting-row">
            <Row title={<span className="ellipsis" title={brand(c.title)}>{brand(c.title) || "A chat without a name"}</span>} says={[c.folder && `Folder ${c.folder}`, chatTime(c.modified / 1000)].filter(Boolean).join(", ")}>
              {done[c.id] ? <Button dense ink aria-label={`Open: ${c.title}`} onClick={() => onOpen(done[c.id])}>Open it</Button> : <Button dense busy={busy === c.id} disabled={busy !== null} aria-label={`Copy it here: ${c.title}`} onClick={() => setAsking(c.id)}>Copy it here</Button>}
            </Row>
            {asking === c.id && <Asks label="Copy this chat" answers={<><Button dense ink onClick={() => void bring(c)}>Yes, copy it</Button><Button dense quiet autoFocus onClick={() => setAsking(null)}>Not now</Button></>}>
              <p>Copy the chat “{brand(c.title) || "without a name"}”{c.folder && <> of the folder {c.folder}</>}, last used {chatTime(c.modified / 1000)}, from {NAMES[from] ?? from} into the folder {folder}? Its messages, pictures and what its tools printed come along; keys and passwords in it are hidden in the copy. {NAMES[from] ?? from} keeps its own.</p></Asks>}
          </div>)}
          {fits.length > most && <Button onClick={() => setMost(most + SHOWN)}>Show more</Button>}
        </>}
      </section>}
    </div>
  );
}
