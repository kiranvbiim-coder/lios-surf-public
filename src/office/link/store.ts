/** The links, kept by the host, and the open screens' part in them: a sheet tells its numbers, a document or presentation gets the offer. */
import { quiet } from "../../failed";
import { invoke } from "../../host";
import { hearScreens, screens, showScreen, type Screen } from "../../screens/contract";
import { parseA1 } from "../sheet/liveSheet";
import type { Picked } from "../host";
import { labelled, NONE, visibleSheets, withLink, withoutLink, type Link, type Links, type Seen } from "./model";

let all: Links = NONE, version = 0;
const hearing = new Set<() => void>();
const changed = () => { version += 1; for (const hear of hearing) hear(); };
export const links = (): Links => all;
export const linksVersion = (): number => version;
export function hearLinks(hear: () => void): () => void {
  hearing.add(hear);
  return () => { hearing.delete(hear); };
}

let loading: Promise<void> | null = null;
const loaded = () => (loading ??= invoke<Links | null>("office_links").then((kept) => { all = kept ?? NONE; changed(); }, (error) => { loading = null; throw error; }));

export async function change(to: (was: Links) => Links): Promise<void> {
  await loaded();
  all = to(all);
  changed();
  await invoke<void>("keep_office_links", { links: all });
}

/** The saved document or presentation that is open, if one is. */
export const target = (): Screen | undefined => screens().findLast((s) => /^(doc|slides):/.test(s.id) && s.file !== undefined);

let folder: string | null = null;
/** The folder of the chat in front, as the host keys folders (office.rs): the AI is shown the sheets of that folder only. */
export async function setChatFolder(path: string | null): Promise<void> {
  folder = null;
  if (path === null) return;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(path));
  folder = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** What an open sheet shows in its cells; `shown` asks the grid, which has worked the formulas out. A sheet with no file yet is not followed. */
export function followSheet(file: () => Picked | null, updates: { on: (name: "update", hear: () => void) => void; off: (name: "update", hear: () => void) => void },
  cells: () => { sheet: string; ref: string }[], shown: (sheet: string, ref: string) => string | undefined): () => void {
  let later = 0;
  const note = () => {
    // Asked each time: a new sheet gets its file when it is saved.
    const at = file();
    if (!at) return;
    const seen = cells().flatMap(({ sheet, ref }): Seen[] => {
      const place = parseA1(ref);
      return place ? [{ sheet, ref, ...place, shown: shown(sheet, ref)?.trim() ?? "" }] : [];
    });
    // A grid that shows nothing at all while cells are filled is not ready yet: what was kept stays.
    if (seen.length > 0 && seen.every((cell) => cell.shown === "")) return;
    void change((was) => ({ ...was, sheets: { ...was.sheets, [at.key]: { title: at.name, folders: at.folders, cells: labelled(seen) } } })).catch(quiet("told again with the next change of the sheet"));
  };
  // Formulas are worked out a moment after a change.
  const heard = () => { window.clearTimeout(later); later = window.setTimeout(note, 800); };
  updates.on("update", heard);
  heard();
  return () => { updates.off("update", heard); window.clearTimeout(later); note(); };
}

const text = (value: unknown) => String(value ?? "").trim();
/** For the AI, beside an open document or presentation: the numbers it may use, and how it says that it used one. */
const numbers = (): Screen => ({
  id: "numbers", title: "Numbers from sheets",
  read: async () => {
    await loaded();
    const lines = visibleSheets(all, folder, target()?.file).flatMap(([, sheet]) => sheet.cells.slice(0, 100).map((c) => `${sheet.title} ${c.at} (${[c.row, c.column].filter(Boolean).join(", ")}): ${c.value}`));
    return lines.length ? lines.join("\n") : "No sheet of this folder with labelled numbers has been open yet.";
  },
  actions: [{
    name: "uses_number", label: "Remember where a number came from", changes: true, undo: true, required: ["sheet", "cell", "written"],
    description: "After you wrote a number from a sheet into the open document or presentation, say so here: the person is then offered an update when the number changes in the sheet.",
    inputs: { sheet: { type: "string", description: "The sheet file, as listed." }, cell: { type: "string", description: "As listed, for example \"Sheet1!B4\"." }, written: { type: "string", description: "The number exactly as you wrote it." } },
    run: async (input) => {
      await loaded();
      const to = target()?.file, title = text(input.sheet), at = text(input.cell), written = text(input.written);
      if (to === undefined) throw new Error("No saved document or presentation is open.");
      const found = visibleSheets(all, folder, to).flatMap(([key, sheet]) => (sheet.title === title ? sheet.cells.filter((c) => c.at === at).map((c) => ({ key, c })) : []));
      if (found.length > 1) throw new Error(`Two files are called ${title}; the person has to say which one, with the button.`);
      const [one] = found;
      if (!one || !written) throw new Error("Name a sheet file and cell as listed, and the number as you wrote it.");
      const link: Link = { target: to, sheet: one.key, title, cell: { at, row: one.c.row, column: one.c.column }, written };
      await change((was) => withLink(was, link));
      return { said: `Remembered that ${written} comes from ${title}, ${at}.`, undo: async () => { await change((was) => withoutLink(was, link)); return null; } };
    },
  }],
});

let close: (() => void) | null = null, busy = false;
hearScreens(() => {
  if (busy) return;
  busy = true;
  const open = target();
  if (open && !close) {
    void loaded().catch(quiet("read again when it is needed"));
    close = showScreen(numbers());
    // The one the person looks at stays the newest.
    showScreen(open);
  } else if (!open && close) {
    close();
    close = null;
  }
  busy = false;
});
