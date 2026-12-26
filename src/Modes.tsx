import { useEffect, useRef, useState } from "react";
import { quiet } from "./failed";
import { engineCommand, hearAnswers, runCommand } from "./ipc";
import { Button, Notice, Row } from "./kit/parts";
import { afterAnswer, fromState, type Known, type Mode, MODES, shownAnswer, standing } from "./modesLogic";
import { Status } from "./pageParts";

/** The ways the AI can work in: what is on now, a press for each command, and the engine's own answer. What it does not tell is said to be not known. */
export function Modes({ ready, working, onChanged, start = {} }: { ready: boolean; working: boolean; onChanged: () => void; start?: Known }) {
  const [known, setKnown] = useState<Known>(start);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<{ id: string; text: string; wrong?: true } | null>(null);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  /** The speeds stand in the chat's own state. */
  const readState = () => void engineCommand("get_state").then((s) => { if (here.current) setKnown((k) => fromState(k, s as Parameters<typeof fromState>[1])); }, quiet("each line says that it is not known until asked"));
  // A turn, or a command typed in the message box, can change any of these: what was known is forgotten when it begins, and what is printed meanwhile is heard.
  useEffect(() => { if (working) { setKnown({}); setSaid(null); } }, [working]);
  useEffect(() => { if (ready && !working) readState(); }, [ready, working]);
  useEffect(() => hearAnswers((answer) => setKnown((k) => afterAnswer(k, answer))), []);
  const send = async (mode: Mode, command: string) => {
    setBusy(mode.id); setSaid(null);
    try {
      const answer = await runCommand(command);
      if (!here.current) return;
      setSaid({ id: mode.id, text: shownAnswer(answer) });
      if (command !== mode.ask) { readState(); onChanged(); }
    } catch (e) { if (here.current) setSaid({ id: mode.id, text: String(e).replace(/^Error: /, ""), wrong: true }); } finally { if (here.current) setBusy(null); }
  };
  const off = !ready || working || busy !== null;
  return (
    <div className="k-stack" data-added="" data-testid="modes">
      {!ready ? <Notice>{working ? "The AI is working. These can be changed when it is done." : "Open a chat first. Most of these belong to the chat that is open."}</Notice> : <p className="k-lead">Each press sends the command to the AI program, as if you had typed it. Its answer stands here and in the chat.</p>}
      {MODES.map((m) => {
        const is = known[m.id];
        return (
          <div className="setting-row mode-row" key={m.id} data-mode={m.id}>
            <Row title={<>{m.name} <Status tone={is ? "ok" : "off"}>{standing(is)}</Status></>} says={<>{m.says}<code>{[m.on, m.off].filter(Boolean).join(", ")}</code></>}>
              {m.ask && <Button quiet dense disabled={off} aria-label={`Ask: ${m.name}`} onClick={() => void send(m, m.ask!)}>Ask</Button>}
              {m.on && is !== true && <Button dense disabled={off} busy={busy === m.id} aria-label={`${m.onWord ?? "Switch on"}: ${m.name}`} onClick={() => void send(m, m.on!)}>{m.onWord ?? "Switch on"}</Button>}
              {is !== false && (m.on || is) && <Button dense disabled={off} busy={busy === m.id} aria-label={`${m.offWord ?? "Switch off"}: ${m.name}`} onClick={() => void send(m, m.off)}>{m.offWord ?? "Switch off"}</Button>}
            </Row>
            {m.always && <p className="k-says">{m.always}</p>}
            {said?.id === m.id && <p className={said.wrong ? "k-wrong" : "k-says mode-answer"} role="status">{said.text}</p>}
          </div>
        );
      })}
    </div>
  );
}
