import { verdictWords } from "../../finance/verdict";
import type { Screen, ScreenAction } from "../../screens/contract";
import { changeShape, checkOf, readForAi, readRange, setCells, type OpenSheet } from "./openSheet";

/** What the AI is told about an open sheet and what it may do there (screens/contract.ts). */
const SHEET = { type: "string" as const, description: "The sheet's name. Left out: the one in front." };
const AT = { type: "string" as const, description: "A row number (1, 2, …) for rows, a column letter for columns." };
const COUNT = { type: "number" as const, description: "How many; 1 when left out." };

const shape = (open: OpenSheet, name: string, label: string, change: "insert" | "delete", axis: "rows" | "cols"): ScreenAction => ({
  name, label, changes: true, undo: true, required: ["at"], inputs: { sheet: SHEET, at: AT, count: COUNT },
  description: `${label} in the sheet, at the given ${axis === "rows" ? "row" : "column"}. Formulas follow. Addresses move, so read again afterwards.`,
  run: async (input, by) => changeShape(open, { sheet: text(input.sheet), change, axis, at: String(input.at ?? ""), count: input.count === undefined ? undefined : Number(input.count) }, by),
});
const text = (value: unknown) => (value === undefined || value === null ? undefined : String(value));

export const sheetScreen = (id: string, title: string, open: OpenSheet): Screen => ({
  id, title,
  read: async () => readForAi(open),
  actions: [
    {
      name: "set_cells", label: "Change cells", changes: true, undo: true, required: ["cells"],
      description: "Writes cells by address. A formula begins with \"=\". An empty string empties a cell. A cell the person changed since your last read is left alone and named.",
      inputs: { sheet: SHEET, cells: { type: "object", description: "Address to value, for example {\"B2\": 1200, \"B3\": \"=B2*1.18\"}." },
        from: { type: "object", description: "In a sheet with a \"Sources\" tab every number needs this, by address: {\"B7\": {kind: \"filed|official|provider|web|worked_out|assumed|taken_as_zero\", name, address, as_of, unit (\"million USD\", \"million shares\", \"ratio\" for a percentage written as a fraction, \"USD per share\"), quote (web: the words read, at most 300 characters), reason (assumed, worked_out), other (a second source that disagrees), checked (false when the calculator's answer.check.checked is false)}}." } },
      run: async (input, by) => {
        const cells = input.cells;
        if (!cells || typeof cells !== "object" || Array.isArray(cells) || Object.values(cells).some((v) => v !== null && !["string", "number", "boolean"].includes(typeof v))) throw new Error("Give the cells as addresses with a text or a number each, for example {\"B2\": 1200}.");
        return setCells(open, { sheet: text(input.sheet), cells: cells as Record<string, string | number | boolean | null>, from: input.from as Record<string, unknown> | undefined }, by);
      },
    },
    {
      name: "read_cells", label: "Read cells", changes: false, undo: false, required: ["range"],
      description: "Shows a part of a sheet the short reading left out. A filled cell must have been shown to you before you may change or delete it.",
      inputs: { sheet: SHEET, range: { type: "string", description: "Two corners, for example \"A601:D900\"." } },
      run: async (input) => ({ said: readRange(open, { sheet: text(input.sheet), range: String(input.range ?? "") }) }),
    },
    shape(open, "insert_rows", "Insert rows", "insert", "rows"),
    shape(open, "delete_rows", "Delete rows", "delete", "rows"),
    shape(open, "insert_columns", "Insert columns", "insert", "cols"),
    shape(open, "delete_columns", "Delete columns", "delete", "cols"),
    {
      name: "check_valuation", label: "Check the valuation", changes: false, undo: false, required: [], inputs: {},
      description: "For a valuation workbook: the program's check of whether it is finished. Call it before you say a valuation is finished; while it lists anything, it is not: say what it lists.",
      run: async () => {
        await open.finish();
        // The grid works the formulas out after a change, not with it.
        await new Promise((worked) => setTimeout(worked, 600));
        const check = checkOf(open);
        return { said: check ? verdictWords(check) : "This is no valuation workbook LiOS built, so there is nothing to check." };
      },
    },
  ],
});
