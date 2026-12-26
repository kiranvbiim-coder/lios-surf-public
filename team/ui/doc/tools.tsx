import type { Editor } from "@tiptap/core";
import type { Command } from "@tiptap/pm/state";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { table } from "./tables.ts";

const Icon = ({ d }: { d: string }) => <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
/** How the keys are called on this computer. */
const mac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
export const keysFor = (letter: string, shift = false) => (mac ? `${shift ? "⇧" : ""}⌘${letter}` : `Ctrl+${shift ? "Shift+" : ""}${letter}`);
const STYLES = [["p", "Normal"], ["1", "Title"], ["2", "Heading"], ["3", "Small heading"], ["quote", "Quote"]] as const;

/** One stop for Tab; the arrow keys move inside. The caret stays in the text when a button is pressed with the mouse. */
export function Tools({ editor, readOnly, can, undo, redo }: { editor: Editor; readOnly: boolean; can: { undo: boolean; redo: boolean }; undo: () => void; redo: () => void }) {
  const bar = useRef<HTMLDivElement>(null), inTable = editor.isActive("table");
  const style = editor.isActive("blockquote") ? "quote" : ([1, 2, 3] as const).find((level) => editor.isActive("heading", { level }))?.toString() ?? "p";
  const setStyle = (v: string) => {
    const c = editor.chain().focus();
    if (v === "quote") c.setParagraph().setBlockquote().run();
    else { if (style === "quote") c.unsetBlockquote(); if (v === "p") c.setParagraph().run(); else c.setHeading({ level: Number(v) as 1 | 2 | 3 }).run(); }
  };
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Escape") { e.preventDefault(); editor.commands.focus(); return; }
    // The focus goes back to the text at once, so this key must end here or it would write a new line there.
    if ((e.key === "Enter" || e.key === " ") && e.target instanceof HTMLButtonElement) { e.preventDefault(); if (!e.repeat) e.target.click(); return; }
    const all = [...bar.current!.querySelectorAll<HTMLElement>("[data-tool]:not(:disabled)")], i = all.indexOf(e.target as HTMLElement), to = { ArrowRight: all[i + 1] ?? all[0], ArrowLeft: all[i - 1] ?? all.at(-1), Home: all[0], End: all.at(-1) }[e.key];
    if (!to || i < 0) return;
    e.preventDefault(); for (const x of all) x.tabIndex = x === to ? 0 : -1; to.focus();
  };
  const tool = (name: string, face: ReactNode, run: () => void, on?: boolean, keys?: string, off = false) => <button key={name} type="button" data-tool tabIndex={-1} disabled={readOnly || off} aria-label={name} title={keys ? `${name} (${keys})` : name} {...(on === undefined ? {} : { "aria-pressed": on })} onMouseDown={(e) => e.preventDefault()} onClick={run}>{face}</button>;
  const go = () => editor.chain().focus(), change = (cmd: Command) => { editor.view.focus(); cmd(editor.state, editor.view.dispatch, editor.view); };
  return <div className="tb" role="toolbar" aria-label="Format" ref={bar} onKeyDown={move}>
    <select data-tool tabIndex={0} disabled={readOnly} aria-label="Text style" value={style} onChange={(e) => setStyle(e.target.value)}>{STYLES.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>
    {tool("Bold", <b>B</b>, () => go().toggleBold().run(), editor.isActive("bold"), keysFor("B"))}
    {tool("Italic", <em>I</em>, () => go().toggleItalic().run(), editor.isActive("italic"), keysFor("I"))}
    {tool("Underline", <u>U</u>, () => go().toggleUnderline().run(), editor.isActive("underline"), keysFor("U"))}
    <i />
    {tool("Bulleted list", <Icon d="M8 5h9M8 10h9M8 15h9M3.5 5h.01M3.5 10h.01M3.5 15h.01" />, () => go().toggleBulletList().run(), editor.isActive("bulletList"))}
    {tool("Numbered list", <Icon d="M9 5h8M9 10h8M9 15h8M3 4l1.5-1v4M3 13h2.5L3 17h3" />, () => go().toggleOrderedList().run(), editor.isActive("orderedList"))}
    {!inTable && tool("Table", <Icon d="M3 4h14v12H3zM3 9h14M10 4v12" />, () => go().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run())}
    {inTable && <>{tool("Add a row", "+ Row", () => change(table.rowAfter))}{tool("Add a column", "+ Column", () => change(table.columnAfter))}{tool("Delete this row", "− Row", () => change(table.deleteRow))}{tool("Delete this column", "− Column", () => change(table.deleteColumn))}{tool("Delete the table", "Delete table", () => go().deleteTable().run())}</>}
    <i />
    {tool("Undo", <Icon d="M7 4L3 8l4 4M3 8h9a4 4 0 010 8h-2" />, undo, undefined, keysFor("Z"), !can.undo)}
    {tool("Redo", <Icon d="M13 4l4 4-4 4M17 8H8a4 4 0 000 8h2" />, redo, undefined, keysFor("Z", true), !can.redo)}
  </div>;
}
