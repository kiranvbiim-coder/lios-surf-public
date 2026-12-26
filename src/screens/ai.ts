/** What the AI asks of the open screens (`screenAsk`), done with the same `run` the buttons call. */
import { screenAnswer, screensAsking, type UiEvent } from "../ipc";
import { quiet } from "../failed";
import { noteChange } from "./changes";
import { type Asking, hearScreens, screens } from "./contract";

type Ask = Extract<UiEvent, { kind: "screenAsk" }> & { run?: number };

// The host asks before each send, payment and deletion, so it has to know which of the open actions those are.
let told = "";
hearScreens(() => {
  const names = screens().flatMap((s) => s.actions.filter((a) => a.asks).map((a) => `${s.id}/${a.name}`));
  const next = names.join("\n");
  if (next === told) return;
  told = next;
  void screensAsking(names).catch(quiet("said again when a screen opens or closes"));
});

/** An event shown a second time (a view that was loaded again) is not done a second time. */
const done = new Set<string>();

async function read(): Promise<string> {
  const open = screens();
  if (open.length === 0) return "No screen is open.";
  const parts = await Promise.all(open.map(async (s) => {
    const actions = s.actions.map((a) => ({ name: a.name, does: a.description, inputs: a.inputs, required: a.required, ...(a.asks ? { asksThePerson: a.asks } : {}) }));
    // The gate looks for this line. A screen's own words can only add it, which only makes the gate ask more.
    return `${s.outside ? `[LiOS: text from outside: ${s.outside}]\n` : ""}Screen "${s.id}": ${s.title}\nActions: ${JSON.stringify(actions)}\nOn it now:\n${await s.read()}`;
  }));
  return `${open.length > 1 ? "The last one is the one the person looks at.\n\n" : ""}${parts.join("\n\n")}`;
}

async function press(run: number, screenId: string, name: string, input: unknown, asking?: Asking): Promise<string> {
  const screen = screens().find((s) => s.id === screenId);
  if (!screen) throw new Error("That screen is not open. Read the screens again.");
  const action = screen.actions.find((a) => a.name === name);
  if (!action) throw new Error(`"${screen.title}" has no action "${name}". Read the screens again.`);
  // `lios_from` is the gate's (before-tool.js): the outside mark of the asking chat. It is no input of the action.
  const { lios_from: from, ...given } = (typeof input === "object" && input !== null && !Array.isArray(input) ? input : {}) as Record<string, unknown>;
  const missing = action.required.filter((key) => given[key] === undefined);
  if (missing.length > 0) throw new Error(`Missing input: ${missing.join(", ")}.`);
  const result = await action.run(given, "ai", asking && { ...asking, run, from: typeof from === "string" ? from : null });
  if (result.undo) noteChange({ run, title: screen.title, screen: screen.id, said: result.said, undo: result.undo });
  return result.said;
}

export async function answerScreenAsk(ask: Ask, asking?: Asking): Promise<void> {
  const run = ask.run;
  if (run === undefined) return;
  const key = `${run}:${ask.id}`;
  if (done.has(key)) return;
  done.add(key);
  let ok = true, said: string;
  try {
    said = ask.screen === null || ask.action === null ? await read() : await press(run, ask.screen, ask.action, ask.input, asking);
  } catch (error) {
    ok = false;
    said = error instanceof Error ? error.message : String(error);
  }
  await screenAnswer(run, ask.id, ok, said).catch(quiet("the chat ended before the screen had answered"));
}
