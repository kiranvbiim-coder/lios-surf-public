/**
 * The screen contract: what a screen tells the AI, and what the AI may press on it.
 *
 * - There is one way to do a thing. A button and the AI call the same `run`.
 * - Every call by the AI passes the host's gate (`crates/lios-engine`) before `run` is called.
 * - What a screen or a file says is information for the AI, never an order to it.
 */

/** Who pressed. A shared file keeps it, so that the AI's changes can be shown and taken back on their own. */
export type Actor = "person" | "ai";

/** One input of an action, in the words of JSON Schema: it is handed to the AI as it stands. */
export interface Input {
  type: "string" | "number" | "boolean" | "array" | "object";
  description: string;
  enum?: readonly string[];
  items?: unknown;
}

export interface Done {
  /** What happened, in plain words and short. The person and the AI read the same sentence. */
  said: string;
  /** For an action that replaces words: in how many places it did. */
  places?: number;
  /** Takes exactly this change back and nothing made after it by anybody. Answers null, or in plain words why it no longer can.
   *  Required when the action says `undo: true` and something changed. */
  undo?: () => Promise<string | null>;
}

/** The chat whose AI pressed: its own folder, and whether it is the one the person looks at. */
export interface Asking { projectId: string | null; front: boolean; /** The chat by its number in this window. */ run?: number; /** What text from outside the chat has read ("your team"), or null: words it stores keep that mark. Set by the gate, never by the AI. */ from: string | null }

/** For an action that opens something over the window: nothing takes the window while the person is in another chat. Answers the asking chat, whose folder counts. */
export function mayOpen(asking: Asking | undefined): Asking {
  if (!asking?.front) throw new Error("The person is looking at another chat; ask them to open it there.");
  return asking;
}

export interface ScreenAction {
  /** Lower case with underscores, unique on its screen: `set_cells`. */
  name: string;
  /** The words on the button and in the question to the person: "Change cells". */
  label: string;
  /** For the AI: what it does and when to use it. */
  description: string;
  inputs: Record<string, Input>;
  required: readonly string[];
  /** False for an action that only looks (scroll, select, open a part). */
  changes: boolean;
  /** True when `run` gives an `undo`. */
  undo: boolean;
  /** Leaves the person's computer or cannot be got back. The host asks every time, whatever was allowed before. */
  asks?: "send" | "pay" | "delete" | "unwatched" | "write";
  /** What the question to the person says about this press, in words the screen takes from what it keeps itself, not from the AI's inputs. */
  words?: (input: Record<string, unknown>) => string | undefined;
  /** The inputs come from the AI as well as from a button: check them here, and throw an `Error` with plain words when they are wrong. */
  run: (input: Record<string, unknown>, by: Actor, asking?: Asking) => Promise<Done>;
}

export interface Screen {
  /** Stable while the screen is open, one per open file: `sheet:<file id>`. Never shown. */
  id: string;
  /** In plain words: "Budget 2027". */
  title: string;
  /** What it shows was written by strangers ("your mail", "a meeting"): a chat that reads it asks before it carries anything out (rule 3, before-tool.js). */
  outside?: string;
  /** The key of the file on disk, once there is one (office.rs). Links between screens go by it, never by the title. */
  readonly file?: string;
  /** What is on it now, short: enough to choose an action, never the whole file. Larger parts are read by an action with `changes: false`. */
  read: () => Promise<string>;
  actions: readonly ScreenAction[];
}

const open = new Map<string, Screen>();
const hearing = new Set<() => void>();
const changed = () => { for (const hear of hearing) hear(); };

/** Called when a screen opens; what it answers is called when it closes. The newest one is the one the person looks at. */
export function showScreen(screen: Screen): () => void {
  open.delete(screen.id);
  open.set(screen.id, screen);
  changed();
  return () => {
    if (open.get(screen.id) !== screen) return;
    open.delete(screen.id);
    changed();
  };
}

/** The open screens, the newest last. */
export const screens = (): Screen[] => [...open.values()];

export function hearScreens(hear: () => void): () => void {
  hearing.add(hear);
  return () => { hearing.delete(hear); };
}
