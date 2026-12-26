// What the document screen needs from the app. The words themselves are in `host` (src/live/host.ts); everything here is about them.
import type { LiveHost } from "../../src/live/host.ts";
import type { Person, PersonId, SaveState, Waiting } from "../source.ts";
import type { Gate } from "./gate.ts";

/** A place in the live document, valid on every computer: Yjs's relative position of `host.copy.doc`, as JSON. */
export type Place = unknown;
export interface Here { person: PersonId; anchor?: Place; head?: Place; /** Goes up when they move: their name shows for 3 seconds. */ moved: number }
/** saving: the last letters are not on the disk yet; only after that anything may say "saved". */
export type DocSave = SaveState | { at: "saving" } | { at: "sending" } | { at: "catching_up" };
export interface NotAdded { id: string; words: string; why: string }

export interface DocSource {
  readonly host: LiveHost;
  /** News for `host` goes through here, so that it waits while a letter is being composed. */
  readonly gate: Gate;
  me(): Person;
  people(): readonly Person[];
  title(): string;
  waiting(): Waiting;
  save(): DocSave;
  /** Opened from a saved state that no other computer has confirmed yet. */
  checking(): boolean;
  here(): readonly Here[];
  /** The AI at work for the person at this computer. `where`: the heading it writes under. */
  ai(): { doing: "reading" | "writing"; where?: string } | null;
  stopAi(): void;
  /** When an answer was written, if known. */
  writtenAt(step: string): string | undefined;
  /** Whose AI thought of it, if somebody else took it in. */
  askedBy?(step: string): PersonId | undefined;
  /** False: this person may only read. */
  canWrite?(): boolean;
  /** Changes of mine and of someone else that had not seen each other. */
  meetings(): readonly { mine: readonly string[]; theirs: readonly string[]; who: PersonId }[];
  /** Own words that will never be added, and why, until `dealtWith`. */
  notAdded(): readonly NotAdded[];
  dealtWith(id: string): void;
  /** People who wrote something here that this LiOS can't read. It is left out, and perhaps what they wrote after it. */
  unread?(): readonly PersonId[];
  retrySave(): Promise<void>;
  /** The own caret, for the others. */
  caret(at: { anchor: Place; head: Place } | null): void;
  /** A small private note on this computer: what this person has seen, whether the chat is folded. */
  note(key: string, value?: string): string;
  subscribe(changed: () => void): () => void;
}
