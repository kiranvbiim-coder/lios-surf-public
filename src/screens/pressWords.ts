/** The words over the card for a press on an open screen: which button, on which screen, and with what. The engine's own prompt stays under them. */
import { quiet } from "../failed";
import { screens, type ScreenAction } from "./contract";

/** As many inputs as the line names; the whole of them stands in the prompt below. */
const SHOWN = 4;

export interface PressWords { title: string; what?: string; /** Sends, pays, deletes, or has no Undo. */ grave: boolean }

/** `Arguments:` of the prompt: the screen, the action and its inputs. Null when it cannot be read, and then nothing is picked out. The engine cuts long
 *  arguments off (a sheet's many cells): then the screen and the action are read from their own lines, which only the outermost object has at that depth
 *  and no value can imitate (a JSON text holds no line break). */
function pressed(detail: string): { screen: string; action: string; input: object } | null {
  const at = detail.search(/^Arguments:/m);
  if (at < 0) return null;
  const text = detail.slice(at + "Arguments:".length);
  if (text.includes("ch elided…]")) {
    const [screen, action] = ["screen", "action"].map((key) => new RegExp(`^  "${key}": "([^"\\\\]*)",?$`, "m").exec(text)?.[1]);
    return screen && action ? { screen, action, input: {} } : null;
  }
  try {
    const all: unknown = JSON.parse(text);
    if (!all || typeof all !== "object" || !("screen" in all) || !("action" in all)) return null;
    const { screen, action } = all;
    if (typeof screen !== "string" || typeof action !== "string") return null;
    const input = "input" in all && all.input && typeof all.input === "object" ? all.input : {};
    return { screen, action, input };
  } catch (error) {
    quiet("the engine's prompt stands whole under the general words")(error);
    return null;
  }
}

/** `{cells: {B2: 1200}, sheet: "Costs"}` is "B2: 1200, sheet: Costs". */
function said(input: object): string | undefined {
  const parts = Object.entries(input).flatMap(([name, value]) =>
    value && typeof value === "object" ? Object.entries(value).map(([k, v]) => `${k}: ${v === "" ? "emptied" : String(v)}`) : [`${name}: ${String(value)}`]);
  if (parts.length === 0) return undefined;
  const line = parts.slice(0, SHOWN).join(", ");
  return parts.length > SHOWN ? `${line} and ${parts.length - SHOWN} more` : line;
}

export function pressWords(detail: string): PressWords {
  const press = pressed(detail);
  const screen = press && screens().find((s) => s.id === press.screen);
  const action: ScreenAction | undefined = screen?.actions.find((a) => a.name === press?.action);
  if (!press || !screen || !action) return { title: "Change something on an open screen", grave: true };
  return { title: `${action.label} in ${screen.title}`, what: action.words?.(press.input as Record<string, unknown>) ?? said(press.input), grave: !!action.asks || (action.changes && !action.undo) };
}
