import { useEffect, useRef, useState } from "react";
import { Button, DataList, DataRow } from "../kit/parts";
import { Line } from "../shell/Home";
import { leaves, leavesIntro } from "./leaves";
import { type HelpId, LEAVES, helpEntries } from "./list";
import { helpPages } from "./pages";

type Open = (id: HelpId | null) => void;

/** Settings, Help: every page by its name. */
export function HelpList({ onOpen }: { onOpen: Open }) {
  return <section data-testid="help-list"><h3>Help pages</h3><div>{helpEntries.map((e) => <Line key={e.id} icon="file" title={e.title} onClick={() => onOpen(e.id)} />)}</div></section>;
}

/** One page of it. `onDo` runs the entry of the search list the page is about, and gives back why it cannot be done now. */
export function HelpPage({ id, onOpen, onDo }: { id: HelpId; onOpen: Open; onDo: (entry: string) => string | undefined }) {
  const page = helpPages.find((p) => p.id === id), [why, setWhy] = useState<string>(), top = useRef<HTMLDivElement>(null);
  // The line that was pressed is gone: the keyboard goes on here.
  useEffect(() => { setWhy(undefined); if (!document.activeElement || document.activeElement === document.body) top.current?.querySelector("button")?.focus(); }, [id]);
  const back = <div className="k-actions" ref={top}><Button quiet dense icon="arrowLeft" onClick={() => onOpen(null)}>All of Help</Button></div>;
  if (id === LEAVES) return <>{back}<section data-testid="help-page"><h3>What leaves your computer</h3><p>{leavesIntro}</p>
    {leaves.map((l) => <DataList key={l.id} label={l.what}><DataRow name="What" value={l.what} /><DataRow name="Where it goes" value={l.to} /><DataRow name="When" value={l.when} /><DataRow name="How to stop it" value={l.stop} /></DataList>)}</section></>;
  return <>{back}{page && <section data-testid="help-page"><h3>{page.title}</h3>{page.text.map((t) => <p key={t}>{t}</p>)}
    {page.opens && <div className="k-actions"><Button onClick={() => setWhy(onDo(page.opens!))}>Open it</Button></div>}{why && <p role="status">{why}</p>}</section>}</>;
}
