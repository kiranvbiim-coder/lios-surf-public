import { useContext, useId } from "react";
import { brand } from "../brand";
import type { Dialog, DialogAnswer } from "../ipc";
import { TakesFocus } from "../cardRest";
import "./cutOff.css";

type Select = Extract<Dialog, { type: "select" }>;
/** The host's question about a step that ran when the program ended: known ONLY by the field `kind` that the host sets. Words of a title prove nothing: the AI or an extension can write any sentence. */
export const isCutOff = (d: Select): boolean => (d as { kind?: string }).kind === "cut_off";

/** The words of a step that was cut off, from the host's parts: its first sentence plain, every step on its own in the code font, the folder's word, and the question after them.
 *  Only the steps scroll, so the sentence, the question and the answers stay in sight. Without parts the title stands as it came. */
function CutWords({ id, title, parts }: { id: string; title: string; parts: NonNullable<Extract<Dialog, { type: "select" }>["parts"]> }) {
  return (
    <>
      <p className="cut-sentence">{brand(title.split("\n\n")[0])}</p>
      <div id={id} className="cut-steps" role="group" tabIndex={0}>
        {parts.askedNow !== undefined && <h4>Cut off:</h4>}
        {parts.cutOff.map((step, i) => <pre key={i}>{brand(step)}</pre>)}
        {parts.askedNow !== undefined && <><h4>Asked for now:</h4><pre>{brand(parts.askedNow)}</pre></>}
        {parts.folder && <><h4>{brand(parts.folder.title)}</h4><p>{brand(parts.folder.text)}</p></>}
      </div>
      <p className="cut-sentence">{title.split("\n\n").at(-1)}</p>
    </>
  );
}

/** A step was cut off, and the AI wants to do it once more. Over the host's whole question stands a line that breaks: how far the step came nobody knows, and the line does not say it.
 *  Leaving it has the keyboard, and nothing is chosen by itself. */
export function CutOff({ d, answer }: { d: Select; answer: (a: DialogAnswer) => void }) {
  const takes = useContext(TakesFocus);
  const stepsId = useId(), parts = d.parts, [yes, no] = d.options; // the host's own words: "again" only where the same step was cut off
  return (
    <div className="dialog cut-off" role="dialog" aria-label={parts ? d.title.split("\n\n")[0] : d.title} aria-describedby={parts ? stepsId : undefined} onKeyDown={(e) => { if (e.key === "Escape") answer({ type: "cancel" }); }}>
      <div className="cut-line" data-added="" aria-hidden="true"><i /><b /></div>
      {parts ? <CutWords id={stepsId} title={d.title} parts={parts} /> : <p className="cut-words" tabIndex={0}>{brand(d.title)}</p>}
      <div className="dialog-actions wrap">
        <button onClick={() => answer({ type: "value", value: yes })}>{yes}</button>
        <button autoFocus={takes} onClick={() => answer({ type: "value", value: no })}>{no}</button>
        <button onClick={() => answer({ type: "cancel" })}>Cancel</button>
      </div>
    </div>
  );
}
