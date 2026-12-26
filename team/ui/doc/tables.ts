// Tables two people change at once. One adds a row while the other adds a column: the row has a cell too few until someone changes the
// table (a cell that came by itself would be signed as this person's, see schema.ts). prosemirror-tables takes every table to be even.
// It keeps 0 for a cell that is not there, and 0 is also where the first row begins: so its commands took the first row for the missing
// cell and deleted it. Here: such a place is no cell, and the person's own step evens the table out before it changes anything.
import { Fragment, type Node, type Slice } from "@tiptap/pm/model";
import { EditorState, Selection, TextSelection, type Command, type Transaction } from "@tiptap/pm/state";
import { __pastedCells, addColumnAfter, addRowAfter, cellAround, CellSelection, deleteColumn, deleteRow, selectedRect, splitCell, TableMap } from "@tiptap/pm/tables";

const isTable = (n: Node) => n.type.spec.tableRole === "table";
const FILL_MAX = 2000;
/** Fills and trims until every row has the same width. Cells are only added at the end of a row, where the gap is seen; no word goes, none moves. */
export function evenOut(tr: Transaction, at: number): Transaction {
  for (let round = 0; round < 100; round++) {
    const table = tr.doc.nodeAt(at); if (!table || !isTable(table)) return tr;
    const bad = TableMap.get(table).problems?.filter((p) => p.type !== "colwidth mismatch") ?? []; if (!bad.length) return tr;
    if (bad.reduce((n, p) => n + (p.type === "missing" ? p.n : 0), 0) > FILL_MAX) return tr; // somebody made it so: what this person types is not the place for thousands of cells
    const p = bad.find((x) => x.type !== "missing") ?? bad[0]!;
    if (p.type === "zero_sized") return tr; // no cell in it at all: nothing to even out
    if (p.type === "missing") { let end = at + 1; for (let r = 0; r <= p.row; r++) end += table.child(r).nodeSize; const last = table.child(p.row).lastChild, type = last?.type ?? tr.doc.type.schema.nodes.tableCell!; tr.insert(end - 1, Fragment.from(Array.from({ length: p.n }, () => type.createAndFill()!))); continue; }
    const cell = table.nodeAt(p.pos)!, { colspan, rowspan } = cell.attrs as { colspan: number; rowspan: number };
    tr.setNodeMarkup(at + 1 + p.pos, null, { ...cell.attrs, ...(p.type === "overlong_rowspan" ? { rowspan: rowspan - p.n } : p.type === "collision" && p.n < colspan ? { colspan: colspan - p.n, colwidth: null } : { rowspan: 1 }) });
  }
  return tr;
}
/** The tables a step of this person changed, evened out. Null: they are. */
export function mended(before: Node, now: EditorState): Transaction | null {
  const old = new Set(before.content.content), tables: number[] = []; let tr: Transaction | null = null;
  now.doc.forEach((n, pos) => { if (old.has(n)) return; if (isTable(n)) tables.push(pos); n.descendants((k, p) => { if (isTable(k)) tables.push(pos + 1 + p); }); });
  for (const pos of tables.reverse()) if (TableMap.get(now.doc.nodeAt(pos)!).problems) tr = evenOut(tr ?? now.tr, pos);
  return tr?.docChanged ? tr : null;
}
/** The same state with the person's table even, and a way back: what is done there becomes one step with the evening out. */
export function evened(state: EditorState): { state: EditorState; tr: Transaction } | null {
  const { $from } = state.selection; let d = $from.depth; while (d > 0 && !isTable($from.node(d))) d--;
  if (!d) return null;
  const tr = evenOut(state.tr, $from.before(d)); return { tr, state: tr.docChanged ? EditorState.create({ doc: tr.doc, selection: sameCells(state.selection, tr) }) : state };
}
export const onEven = (cmd: Command): Command => (state, dispatch, view) => {
  const e = evened(state); if (!e || !e.tr.docChanged) return cmd(state, dispatch, view);
  return cmd(e.state, dispatch && ((t) => { for (const s of t.steps) e.tr.step(s); dispatch(e.tr.setSelection(Selection.fromJSON(e.tr.doc, t.selection.toJSON())).scrollIntoView()); }));
};
/** Pasting: joined cells that reach into the place where the pasted ones go are taken apart first, their words stay in the first part. The library's
 *  own way of doing it writes the new cells to a wrong place in the document (isolateHorizontal leaves out where the table begins). */
export const onPaste = (paste: (state: EditorState, dispatch: (t: Transaction) => void) => boolean, slice: Slice): Command => (first, dispatch) => {
  const s = first.selection, $cell = s instanceof CellSelection ? s.$anchorCell : cellAround(s.$from), size = __pastedCells(slice); if (!$cell || (!size && !(s instanceof CellSelection))) return false; // words into one cell: as everywhere
  const e = evened(first)!, tr = e.tr; let { state } = e; const start = state.selection instanceof CellSelection ? state.selection.$anchorCell.start(-1) : cellAround(state.selection.$from)!.start(-1), now = () => ({ t: tr.doc.nodeAt(start - 1)!, map: TableMap.get(tr.doc.nodeAt(start - 1)!) });
  const at = state.selection instanceof CellSelection ? selectedRect(state) : now().map.findCell(cellAround(state.selection.$from)!.pos - start), area = state.selection instanceof CellSelection || !size ? at : { left: at.left, top: at.top, right: at.left + size.width, bottom: at.top + size.height };
  for (let split = false, more = true; more;) {
    const { t, map } = now(); more = false;
    for (const pos of new Set(map.map)) {
      const r = map.findCell(pos), { colspan, rowspan } = t.nodeAt(pos)!.attrs as { colspan: number; rowspan: number };
      if ((colspan === 1 && rowspan === 1) || r.left >= area.right || r.right <= area.left || r.top >= area.bottom || r.bottom <= area.top) continue;
      splitCell(EditorState.create({ doc: tr.doc, selection: CellSelection.create(tr.doc, start + pos) }), (x) => { for (const k of x.steps) tr.step(k); }); split = more = true; break;
    }
    if (!more && split) { const m = now().map, cell = (row: number, col: number) => start + m.map[Math.min(row, m.height - 1) * m.width + Math.min(col, m.width - 1)]!; state = EditorState.create({ doc: tr.doc, selection: state.selection instanceof CellSelection ? CellSelection.create(tr.doc, cell(at.top, at.left), cell(at.bottom - 1, at.right - 1)) : TextSelection.near(tr.doc.resolve(cell(at.top, at.left) + 1)) }); }
  }
  return paste(state, (t) => { for (const x of t.steps) tr.step(x); dispatch?.(tr.setSelection(Selection.fromJSON(tr.doc, t.selection.toJSON())).scrollIntoView()); });
};
/** A selection after a change: of cells, the same two at its ends. The library stretched a chosen row over a colleague's new cell, or stopped with an error. */
export function sameCells(s: Selection, tr: Transaction): Selection {
  if (!(s instanceof CellSelection)) return s.map(tr.doc, tr.mapping);
  const inside = (pos: number) => tr.mapping.mapResult(pos + 1), a = inside(s.$anchorCell.pos), h = inside(s.$headCell.pos), $a = tr.doc.resolve(a.pos - 1), $h = tr.doc.resolve(h.pos - 1), cell = (n: Node | null) => /cell/.test(String(n?.type.spec.tableRole)); // asked from inside: a cell made a header is still the same cell
  return !a.deletedAcross && !h.deletedAcross && cell($a.nodeAfter) && cell($h.nodeAfter) && $a.node(-1) === $h.node(-1) && $a.start(-1) === $h.start(-1) ? new CellSelection($a, $h) : TextSelection.near(tr.doc.resolve(h.pos));
}
const cells = TableMap.prototype.cellsInRect, content = CellSelection.prototype.content;
TableMap.prototype.cellsInRect = function (rect) { return cells.call(this, rect).filter((pos) => pos !== 0); };
CellSelection.prototype.content = function () { // copying
  const e = evened(EditorState.create({ doc: this.$anchorCell.doc, selection: this })); return content.call(e?.tr.docChanged ? e.state.selection as CellSelection : this);
};
export const table = { rowAfter: onEven(addRowAfter), columnAfter: onEven(addColumnAfter), deleteRow: onEven(deleteRow), deleteColumn: onEven(deleteColumn) };
