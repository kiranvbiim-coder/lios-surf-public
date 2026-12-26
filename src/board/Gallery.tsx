// The Surf board's first page: say what you want to see, the three ready ones with a small drawing, your own boards with their number.
import { useState } from "react";
import { useNamesHidden } from "../accountNames";
import { Button } from "../kit/parts";
import { wish } from "../shell/wish";
import { written } from "./compute";
import { askWords } from "./make";
import type { Board, Kind } from "./spec";
import { lastOf, parsed } from "./store";
import { closeBoards } from "./view";

export const KIND_SAYS: Record<Kind, [string, string]> = {
  business: ["My business", "Sales, how many, the average and who buys most."],
  money: ["My money", "What came in, where it goes and what is left."],
  sheet: ["Any sheet", "Totals, a chart and the largest rows of any table."],
};
const DRAWN: Record<Kind, [string, number[]]> = { business: ["₹3,86,095", [62, 74, 86, 56]], money: ["₹90,000", [58, 74, 70, 82]], sheet: ["583 h", [80, 62, 58, 46]] };
const LATER: [string, string][] = [["My projects", "What is late, who does what"], ["My day", "Meetings, mails, what must be done"], ["Marketing", "Visitors, posts, what works"], ["Study", "Subjects, marks, the next exam"]];

const Bars = ({ heights }: { heights: number[] }) => <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{heights.map((h, i) => <rect key={i} x={(i * 100) / heights.length + 2} y={100 - h} width={100 / heights.length - 4} height={h} />)}</svg>;

/** A board of the person's with its first number as it was last read. */
function Mine({ board, open }: { board: Board; open: () => void }) {
  const hide = useNamesHidden(), last = lastOf(board.id)?.shown ?? [];
  const at = last.findIndex((s) => s.type === "number" && s.value !== null), first = last[at], part = board.parts[at];
  const chart = last.find((s) => s.type === "chart");
  const most = chart?.type === "chart" ? Math.max(1, ...chart.points.map((p) => Math.abs(p.value))) : 1;
  return <li><button type="button" className="board-card mine" onClick={open}>
    <span className="board-peek">
      {first?.type === "number" && part ? <><b>{hide ? "•••" : written(first.value, part.type === "number" ? part.unit : undefined, board.currency)}</b><small>{part.title}</small></> : <small>Not read yet</small>}
      {chart?.type === "chart" && !hide && <Bars heights={chart.points.slice(-6).map((p) => (Math.abs(p.value) / most) * 100)} />}
    </span>
    <b>{board.title}</b><small>{board.source.type === "file" ? board.source.path : board.source.url}</small>
  </button></li>;
}

export function Gallery({ boards, found, folderId, open, make, take, example, watch }: {
  boards: Board[]; found: { path: string; text: string }[]; folderId: string | null;
  open: (id: string) => void; make: (kind: Kind) => void; take: (file: { path: string; text: string }) => void; example: () => void; watch: () => void;
}) {
  const [words, setWords] = useState("");
  // The words go into the message box of a chat, for the person to read and send; without an AI they wait there as any message does.
  const ask = () => { if (folderId && words.trim()) { closeBoards(); setTimeout(() => wish("in-box", askWords(words.trim()).replace("PROJECT", folderId)), 0); } };
  return (
    <div className="board-gallery">
      <form className="board-say" onSubmit={(e) => { e.preventDefault(); ask(); }}>
        <input aria-label="Say what you want to see" placeholder="Say what you want to see…" value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} />
        <Button main type="submit" disabled={!folderId || !words.trim()}>Make it</Button>
      </form>
      {!folderId && <p className="k-says">Choose a folder first: a board reads a sheet in it.</p>}
      {boards.length > 0 && <><h3>Your boards</h3><ul className="board-cards" aria-label="Your boards">{boards.map((b) => <Mine key={b.id} board={b} open={() => open(b.id)} />)}</ul></>}
      {found.length > 0 && <><h3>Boards in this folder</h3><ul className="board-cards" aria-label="Boards in this folder">{found.map((f) => {
        const read = parsed(f.text), there = typeof read !== "string" && boards.some((b) => b.id === read.id);
        return <li key={f.path}><button type="button" className="board-card" onClick={() => take(f)}><b>{there ? "Update" : "Add"} {typeof read === "string" ? f.path : read.title}</b><small>{f.path}{there ? " · what stood before stays under Versions" : ""}</small></button></li>;
      })}</ul></>}
      <h3>Ready to use</h3>
      <ul className="board-cards" aria-label="Ready-made boards">{(Object.keys(KIND_SAYS) as Kind[]).map((kind) => <li key={kind}><button type="button" className="board-card ready" onClick={() => make(kind)}>
        <span className="board-peek"><b>{DRAWN[kind][0]}</b><small>example</small><Bars heights={DRAWN[kind][1]} /></span>
        <b>{KIND_SAYS[kind][0]}</b><small>{KIND_SAYS[kind][1]}</small>
      </button></li>)}</ul>
      <div className="k-actions">
        <Button quiet onClick={watch}>Company watch <span className="board-tag">TEST VERSION</span></Button>
        <Button quiet onClick={example}>See an example</Button>
      </div>
      <h3>Later</h3>
      <ul className="board-later" aria-label="Later">{LATER.map(([name, says]) => <li key={name}><b>{name}</b><small>{says}</small></li>)}</ul>
      <p className="k-says">Boards only read your data.</p>
    </div>
  );
}
