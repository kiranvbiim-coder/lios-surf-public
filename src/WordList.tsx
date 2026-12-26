import { type ReactNode, useRef, useState } from "react";
import { open as chooseFolder } from "./dialog";
import { Button, Field, IconButton } from "./kit/parts";
import { Select } from "./kit/Select";
import { Asks, bring } from "./pageParts";
import { ANSWERS, answered, asksFirst, isOrdered, type ListKind, moved, readItem, whyNot, withItem, without } from "./wordListLogic";

const NOUN: Record<ListKind, { box: string; hint: string; none: string }> = {
  word: { box: "Add to the list", hint: "One word or name", none: "Nothing in this list." },
  folder: { box: "Folder to add", hint: "/Users/me/Documents", none: "No folder in this list." },
  command: { box: "Command to add", hint: "git push *", none: "No command in this list." },
};

/** A setting that is a list: each thing in it on a line of its own, with a way to take it out and a box to add one. Every change is saved at once, and one after
 *  the other: while one is being saved nothing else can be pressed, or the second would be made from the list before the first. `save` gives back why it did not hold.
 *  `asText`: the same setting as the text it is saved as, for whoever wants all of it at once. */
export function WordList({ name, kind, list, save, asText }: { name: string; kind: ListKind; list: unknown[]; save: (list: unknown[]) => Promise<string | null>; asText: ReactNode }) {
  const [typed, setTyped] = useState(""), [wrong, setWrong] = useState<string>(), [busy, setBusy] = useState(false), [text, setText] = useState(false), [asking, setAsking] = useState<{ at: number; what: "up" | "out"; why: string } | null>(null);
  const words = NOUN[kind], box = useRef<HTMLDivElement>(null);
  const change = async (next: unknown[]) => { setBusy(true); setWrong(undefined); setAsking(null); const why = await save(next); setBusy(false); if (why) setWrong(why); return why === null; };
  const add = async (word: string) => { const why = whyNot(name, kind, list, word); if (why) { setWrong(why); return; } if (await change(withItem(kind, list, word))) setTyped(""); };
  /** The button that was pressed goes with its line: the keyboard goes to the next one, or to the box. */
  const takeOut = async (at: number) => { if (!(await change(without(list, at)))) return; requestAnimationFrame(() => { const all = box.current?.querySelectorAll<HTMLElement>("[data-out]"); (all?.[Math.min(at, all.length - 1)] ?? box.current?.querySelector("input"))?.focus(); }); };
  const doIt = (at: number, what: "up" | "out") => { setAsking(null); void (what === "up" ? change(moved(list, at)) : takeOut(at)); };
  const ask = (at: number, what: "up" | "out") => { const why = asksFirst(kind, list, at, what); if (!why) { doIt(at, what); return; } setAsking({ at, what, why }); requestAnimationFrame(() => bring(box.current?.querySelector(".p-asks"))); };
  const pick = async () => { const folder = await chooseFolder({ directory: true, multiple: false, title: "Choose a folder" }); if (typeof folder === "string") await add(folder); };
  return (
    <div ref={box} className="word-list" data-added="" data-testid="word-list">
      {text ? asText : <>
        {kind === "command" && <p className="k-says">The first line that fits decides.</p>}
        {list.length === 0 ? <p className="k-says">{words.none}</p> : <ul aria-label={`In the list ${name}`}>
          {list.map((item, i) => {
            const { text: says, known, answer } = readItem(kind, item);
            return (
              <li key={`${i}-${says}`} data-known={known}>
                <span className={known ? undefined : "mono"}>{says}{!known && <small>Not understood here. It stays as it is.</small>}</span>
                {answer && <Select label={`What happens with ${says}`} value={answer} choices={Object.entries(ANSWERS).filter(([id]) => id !== "allow" || answer === "allow").map(([id, label]) => ({ id, label }))} onChange={(to) => void change(answered(list, i, to))} />}
                {isOrdered(name) && i > 0 && <IconButton dense icon="arrowUp" label={`Move ${says} up`} disabled={busy} onClick={() => ask(i, "up")} />}
                <IconButton dense data-out="" icon="x" label={`Take ${says} out`} disabled={busy} onClick={() => ask(i, "out")} />
                {asking?.at === i && <Asks label={`About ${says}`} answers={<><Button dense onClick={() => doIt(i, asking.what)}>{asking.what === "up" ? "Move it up" : "Take it out"}</Button><Button quiet dense onClick={() => setAsking(null)}>Keep it</Button></>}>{asking.why}</Asks>}
              </li>
            );
          })}
        </ul>}
        <form onSubmit={(e) => { e.preventDefault(); if (!busy) void add(typed); }}>
          <Field label={words.box} labelHidden aria-label={`${words.box}: ${name}`} placeholder={words.hint} value={typed} spellCheck={false} onChange={(v) => { setTyped(v); setWrong(undefined); }} error={wrong} />
          <Button dense type="submit" busy={busy}>Add</Button>
          {kind === "folder" && <Button dense quiet disabled={busy} onClick={() => void pick()}>Choose a folder…</Button>}
        </form>
      </>}
      <Button dense quiet onClick={() => setText(!text)}>{text ? "Show as a list" : "Edit as text"}</Button>
    </div>
  );
}
