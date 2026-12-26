// "Hide names and amounts" holds on a board too, on what is drawn and on what is saved out.
import type { Shown } from "./compute";

const BLANK = "•••";
export function hidden(shown: Shown): Shown {
  switch (shown.type) {
    case "number": return { ...shown, value: null, from: { ...shown.from, rule: BLANK, notes: [], maybe: [] } };
    case "chart": return { ...shown, points: shown.points.map(() => ({ label: "•", value: 0 })), from: { ...shown.from, rule: BLANK, notes: [], maybe: [] } };
    case "table": return { ...shown, rows: shown.rows.map((r) => r.map(() => BLANK)), from: { ...shown.from, rule: BLANK, notes: [], maybe: [] } };
    case "note": return { type: "note", text: BLANK };
    case "ask": return { ...shown, example: BLANK };
    case "broken": return shown;
  }
}
