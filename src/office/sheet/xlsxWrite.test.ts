// A new .xlsx keeps what the person sees: bold, colours, alignment, column widths and frozen rows. Read back here by the reader the app uses; the same
// file was read once by openpyxl, which is not ours (see the commit).
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import type { SpreadsheetContent } from "./model";
import { writeSheetFile } from "./xlsxWrite";

const content: SpreadsheetContent = { kind: "spreadsheet", activeSheetId: "a", calculationMode: "automatic", sheets: [{
  id: "a", name: "Looks", names: {}, rowCount: 20, columnCount: 5, columnWidths: { A: 44, C: 18 }, frozen: { rows: 2, columns: 1 },
  cells: {
    A1: { raw: "Head", format: null, style: { bold: true, color: "#ff8800" } },
    B1: { raw: "1234.5", format: "#,##0.0", style: { italic: true, underline: true, fill: "rgb(0, 0, 0)", align: "right" } },
    C1: { raw: "", format: null, style: { fill: "#123" } },
    A2: { raw: "=B1*2", format: "0.0%" },
  },
}, { id: "b", name: "Plain", names: {}, rowCount: 20, columnCount: 5, cells: { A1: { raw: "x", format: null } } }] };

test("a new file keeps looks, widths and frozen rows, and says nothing is lost", () => {
  const { bytes, lost } = writeSheetFile(null, null, content);
  assert.deepEqual(lost, []);
  if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
  const files = unzipSync(bytes), styles = strFromU8(files["xl/styles.xml"]!), sheet = strFromU8(files["xl/worksheets/sheet1.xml"]!);
  assert.match(styles, /<b\/>.*<color rgb="FFFF8800"\/>/);
  assert.match(styles, /<fgColor rgb="FF112233"\/>/);
  assert.match(sheet, /<pane xSplit="1" ySplit="2" topLeftCell="B3" state="frozen"\/>/);
  assert.match(sheet, /<col min="3" max="3" width="18" customWidth="1"\/>/);
  assert.doesNotMatch(strFromU8(files["xl/worksheets/sheet2.xml"]!), /<cols>|<pane/);
});

test("a colour the file has no words for is said to be lost", () => {
  const odd = structuredClone(content);
  odd.sheets[0]!.cells.A1!.style = { color: "tomato" };
  assert.deepEqual(writeSheetFile(null, null, odd).lost, ["Bold, italic, colours and alignment that you set"]);
});
