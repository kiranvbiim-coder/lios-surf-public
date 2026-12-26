/** What was learnt for suggestions: the words written twice or more, each to be taken away, and all of it at once. */
import { useState } from "react";
import { Button, Row } from "./kit/parts";
import { forgetLearnt, forgetWord, learnt, learntWords } from "./learnt";

const SHOWN = 100;
export function LearntRow() {
  const [, setChanged] = useState(0), [shown, setShown] = useState(false);
  const words = learntWords(), nothing = learnt().length === 0;
  const change = (act: () => void) => { act(); setChanged((n) => n + 1); window.dispatchEvent(new Event("lios-learnt")); };
  return (
    <>
      <Row title="Learnt words" says="Kept on this computer only; in a backup only if you switch it on there. A message with a key, password, card or account number is never learnt; pasted text is left out.">
        <Button dense disabled={words.length === 0} onClick={() => setShown((s) => !s)}>{shown ? "Hide" : `Show ${words.length}`}</Button>
        <Button dense disabled={nothing} onClick={() => change(forgetLearnt)}>Forget what was learnt</Button>
      </Row>
      {shown && <ul className="k-learnt" aria-label="Learnt words">{words.slice(0, SHOWN).map((w) => <li key={w}><Button quiet dense title={`Forget “${w}”`} onClick={() => change(() => forgetWord(w))}>{w} ×</Button></li>)}</ul>}
    </>
  );
}
