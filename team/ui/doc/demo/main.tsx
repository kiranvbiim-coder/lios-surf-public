import "./crypto.ts";
import "../../messages.css"; // the pretend chat uses its box to write in
import { useReducer, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { answersIn } from "../letters.ts";
import type { DocEditor } from "../editor.ts";
import { Button, Team } from "../../parts.tsx";
import { DocumentScreen } from "../screen.tsx";
import { DemoDoc, type DocScene } from "./source.ts";

const q = new URLSearchParams(location.search), pages = Number(q.get("pages") ?? 200);
document.documentElement.dataset.theme = q.get("theme") ?? "light";
const source = new DemoDoc((q.get("scene") ?? "normal") as DocScene, pages);

/** The pretend chat: what the AI did, with its Undo, also after its colour has faded. */
function Chat({ editor }: { editor: DocEditor | null }) {
  const [, again] = useReducer((n: number) => n + 1, 0), [say, setSay] = useState("");
  useEffect(() => source.subscribe(again), []);
  const answers = answersIn(source.host.copy).filter((a) => a.by === source.me().id);
  return <>
    {!answers.length && <p className="mut">Tell the AI what this document is for, or just start typing.</p>}
    {answers.map((a) => <div key={a.step} className="stackc"><p className="me">Tighten the risks section and add the delivery dates.</p>
      <p>{a.gone ? "You undid my change." : source.ai() ? "I'm rewriting it now. I'll leave the rest alone." : `I made ${a.ids.length === 1 ? "1 change" : `${a.ids.length} changes`}. Nothing else changed.`}</p>
      <div className="t-row"><Button onClick={() => { if (a.gone) editor?.putBack(a); else editor?.undoAnswer(a); }}>{a.gone ? "Put it back" : "Undo this change"}</Button></div></div>)}
    <form className="t-composer" style={{ marginTop: "auto" }} onSubmit={(e) => { e.preventDefault(); setSay(""); void source.write(`answer-${answers.length + 1}`, 24, 60); }}><div className="line"><textarea rows={1} aria-label="Ask the AI" placeholder="Ask the AI" value={say} onChange={(e) => setSay(e.target.value)} /><Button main type="submit">Send</Button></div></form>
  </>;
}
function Demo() {
  const [editor, setEditor] = useState<DocEditor | null>(null);
  return <DocumentScreen source={source} chat={q.get("chat") === "0" ? undefined : <Chat editor={editor} />} actions={<Button>Share</Button>} onReady={(e) => { setEditor(e); Object.assign(window, { ed: e }); if (source.scene === "ai_undone") for (const a of answersIn(source.host.copy)) e.undoAnswer(a); }} />;
}
Object.assign(window, { demo: source });
if (q.get("here") === "0") source.nobody();
if (q.get("gate") === "off") source.gate.compose = () => {}; // to show that the tests need it
if (q.get("live") === "1") { void source.typeSlowly(source.ravi, 5, 27, " He also asks about the meter."); void source.write("live", 24, 150); }
createRoot(document.getElementById("root")!).render(<Team><Demo /></Team>);
