/** What a sheet holds, as read from a file and as written to one (the old app's spreadsheet content, without what only finance needs). */
export interface SpreadsheetCellStyle { bold?: boolean; italic?: boolean; underline?: boolean; color?: string; fill?: string; align?: "left" | "center" | "right" }
/** `raw` is exactly what was typed or read: a formula starts with "=". `lineage` is kept if a cell carries it; nothing here writes it. */
export interface SpreadsheetCell { raw: string; format: string | null; style?: SpreadsheetCellStyle; comment?: string; lineage?: unknown }
export interface SpreadsheetSheet {
  id: string; name: string; cells: Record<string, SpreadsheetCell>; names: Record<string, string>; rowCount: number; columnCount: number;
  columnWidths?: Record<string, number>; frozen?: { rows: number; columns: number };
}
export interface SpreadsheetContent { kind: "spreadsheet"; sheets: SpreadsheetSheet[]; activeSheetId: string; calculationMode: "automatic" | "manual" }

export const blankSheet = (): SpreadsheetContent => ({ kind: "spreadsheet", activeSheetId: "sheet-1", calculationMode: "automatic",
  sheets: [{ id: "sheet-1", name: "Sheet1", cells: {}, names: {}, rowCount: 100, columnCount: 26 }] });
