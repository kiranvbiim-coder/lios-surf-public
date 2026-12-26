// Where boards are (the app's own folder, board.rs) and how their sheets are read. A board only reads.
import { invoke } from "../host";
import { quiet } from "../failed";
import type { Table, HowRead } from "./read";
import { readTables } from "./read";
import { checkBoard, type Board, type Source } from "./spec";
import type { Shown } from "./compute";

export const listBoards = async (): Promise<Board[]> => {
  const all = await invoke<string[]>("board_list");
  return all.flatMap((text) => { const board = parsed(text); return typeof board === "string" ? [] : [board]; }).sort((a, b) => a.title.localeCompare(b.title));
};
export function parsed(text: string): Board | string {
  let value: unknown;
  try { value = JSON.parse(text); } catch (cause) { quiet("said as a board that cannot be read")(cause); return "The file is not a board: it cannot be read."; }
  return checkBoard(value);
}
/** Written only when it passes the same check as a stranger's. */
export const writeBoard = async (board: Board): Promise<void> => {
  const checked = checkBoard(JSON.parse(JSON.stringify(board)));
  if (typeof checked === "string") throw new Error(checked);
  await invoke<void>("board_write", { id: checked.id, text: JSON.stringify(checked, null, 1) });
};
export const boardVersions = (id: string) => invoke<number[]>("board_versions", { id });
export const boardVersion = async (id: string, at: number): Promise<Board | string> => parsed(await invoke<string>("board_version", { id, at }));
export const removeBoard = async (id: string): Promise<void> => { await invoke<void>("board_remove", { id }); forgetLast(id); };
export const folderSheets = (projectId: string) => invoke<string[]>("board_sheets", { projectId });
export const folderBoards = (projectId: string) => invoke<{ path: string; text: string }[]>("board_found", { projectId });
/** When the sheet was last changed. */
export const changedAt = (projectId: string, path: string) => invoke<number>("board_changed", { projectId, path });

const SHEET_LINK = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/(?!e\/)([\w-]{20,})(?:[/?#]|$)/;
/** What is asked for: a shared Google Sheet's page is asked for as its file, everything else as typed. */
export const fetchable = (url: string): string => {
  const sheet = SHEET_LINK.exec(url);
  return sheet ? `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=xlsx` : url;
};
/** What a fetched file is, told by how it begins: the address says nothing reliable. */
export const webName = (bytes: Uint8Array): string => {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return "web.xlsx";
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return "web.xls";
  return new TextDecoder().decode(bytes.subarray(0, 512)).trimStart().startsWith("<") ? "web.html" : "web.csv";
};

/** The person's yes for a board's web address, kept in the window: nothing but a press of theirs writes it, and another address is asked about again. */
const webKey = (id: string) => `lios.board.web.${id}`;
export const webAllowed = (id: string, url: string): boolean => localStorage.getItem(webKey(id)) === url;
export const allowWeb = (id: string, url: string): void => localStorage.setItem(webKey(id), url);

/** The rows of the sheet, read away from the window where it can be; `signal` stops the reading. A web address is only asked for after the person's yes. */
export async function readSheet(source: Source, how: Record<string, HowRead> = {}, signal?: AbortSignal): Promise<Table[]> {
  const bytes = new Uint8Array(await (source.type === "file" ? invoke<ArrayBuffer>("board_source", { projectId: source.projectId, path: source.path }) : invoke<ArrayBuffer>("board_web", { url: fetchable(source.url) })));
  signal?.throwIfAborted();
  const path = source.type === "file" ? source.path : webName(bytes);
  if (source.type === "web" && path === "web.html" && SHEET_LINK.test(source.url)) throw new Error("This Google Sheet is not open to people who have the link. Share it that way, or save a copy of it into the folder.");
  if (typeof Worker === "undefined") return readTables(path, bytes, how);
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  try {
    return await new Promise<Table[]>((done, fail) => {
      const stop = () => fail(new Error("Stopped."));
      signal?.addEventListener("abort", stop, { once: true });
      worker.onmessage = (e: MessageEvent<{ tables?: Table[]; problem?: string }>) => (e.data.tables ? done(e.data.tables) : fail(new Error(e.data.problem)));
      worker.onerror = () => fail(new Error("The file could not be read."));
      worker.postMessage({ name: path, bytes, how }, [bytes.buffer]);
    });
  } finally { worker.terminate(); }
}

/** The last numbers that could be read, for the day the file is gone. */
export interface Last { at: number; shown: Shown[] }
const key = (id: string) => `lios.board.${id}`;
export const keepLast = (id: string, last: Last): void => { try { localStorage.setItem(key(id), JSON.stringify(last)); } catch (cause) { quiet("then a broken file shows no numbers")(cause); } };
export const lastOf = (id: string): Last | null => {
  try { return JSON.parse(localStorage.getItem(key(id)) ?? "null") as Last | null; } catch (cause) { quiet("as if no numbers were kept")(cause); return null; }
};
const forgetLast = (id: string) => { try { localStorage.removeItem(key(id)); localStorage.removeItem(webKey(id)); } catch (cause) { quiet("it is not read again")(cause); } };
/** A name for a new board that no other has. */
export const freeId = (title: string, taken: Board[]): string => {
  const base = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "board";
  let id = base;
  for (let n = 2; taken.some((b) => b.id === id); n++) id = `${base}-${n}`;
  return id;
};
