/** Over an open document or presentation: numbers that changed in their sheet, offered for updating. Nothing changes until the person presses. */
import { useEffect, useState, useSyncExternalStore } from "react";
import { quiet } from "../../failed";
import { frontRun } from "../../ipc";
import { Button, Field, Notice } from "../../kit/parts";
import { Select } from "../../kit/Select";
import { noteChange } from "../../screens/changes";
import { hearScreens, type Screen } from "../../screens/contract";
import { changedFor, withLink, withoutLink, type Changed, type Link } from "./model";
import { change, hearLinks, links, linksVersion, setChatFolder, target } from "./store";
import "./link.css";

const SHOWN = 3;
const put = (link: Link) => change((was) => withLink(was, link));

/** `folder`: that of the chat in front. */
export function LinkOffer({ folder }: { folder: string | null }) {
  useEffect(() => { void setChatFolder(folder).catch(quiet("without it the AI is shown only the sheets the document already uses")); }, [folder]);
  const open = useSyncExternalStore(hearScreens, target);
  useSyncExternalStore(hearLinks, linksVersion);
  if (!open?.file) return null;
  return <Offers key={open.file} open={open} file={open.file} />;
}

function Offers({ open, file }: { open: Screen; file: string }) {
  const [wrong, setWrong] = useState<string | null>(null), [busy, setBusy] = useState(false), [adding, setAdding] = useState(false);
  /** A number that stands more than once: nothing is changed until the person says all of them. */
  const [many, setMany] = useState<{ link: Link; now: string; places: number | undefined } | null>(null);
  const all = links(), changed = changedFor(all, file);
  const failed = (cause: unknown) => setWrong(cause instanceof Error ? cause.message : String(cause));
  const update = async (link: Link, now: string, every: boolean) => {
    const replace = open.actions.find((a) => a.name === "replace_text");
    if (!replace) { setWrong(`This cannot be changed from here. Change ${link.written} to ${now} by hand.`); return; }
    setBusy(true); setWrong(null); setMany(null);
    try {
      const done = await replace.run({ from: link.written, to: now }, "person");
      const back = done.undo;
      // Nothing was changed: the link stays as it was, and it is said.
      if (!back) { setWrong(done.said); return; }
      if (!every && done.places !== 1) {
        const why = await back();
        if (why === null) setMany({ link, now, places: done.places });
        else setWrong(why);
        return;
      }
      await put({ ...link, written: now, kept: undefined });
      noteChange({ run: frontRun(), title: open.title, said: done.said, undo: async () => { const why = await back(); if (why === null) await put(link); return why; } });
    } catch (cause) { failed(cause); }
    finally { setBusy(false); }
  };
  const some = Object.values(all.sheets).some((sheet) => sheet.cells.length > 0);
  if (changed.length === 0 && !some && !wrong) return null;
  const offer = ({ link, now }: Changed) => {
    const key = `${link.sheet}/${link.cell.at}`, what = `${link.cell.row || link.cell.column} in ${link.title}`;
    if (now === null) return <Notice key={key} kind="warning" actions={<Button dense onClick={() => void change((was) => withoutLink(was, link)).catch(failed)}>Forget it</Button>}>I no longer know where {link.written} ({what}) stands.</Notice>;
    if (many?.link === link) return (
      <Notice key={key} actions={<>
        <Button dense ink busy={busy} onClick={() => void update(link, now, true)}>Change all{many.places ? ` ${many.places}` : ""}</Button>
        <Button dense quiet disabled={busy} onClick={() => setMany(null)}>Leave it</Button>
      </>}>{link.written} {many.places ? "stands in more than one place" : "may stand in more than one place"} here. Changing it to {now} would change every one of them, also any that mean something else.</Notice>
    );
    return (
      <Notice key={key} actions={<>
        <Button dense ink busy={busy} onClick={() => void update(link, now, false)}>Update</Button>
        <Button dense quiet disabled={busy} onClick={() => void put({ ...link, kept: now }).catch(failed)}>Keep {link.written}</Button>
      </>}>{what} changed: {link.written} is now {now}.</Notice>
    );
  };
  return (
    <div className="link-offers" data-testid="link-offers">
      {wrong && <Notice kind="warning" actions={<Button dense onClick={() => setWrong(null)}>Close</Button>}>{wrong}</Notice>}
      {changed.slice(0, SHOWN).map(offer)}
      {adding ? <Add target={file} onDone={() => setAdding(false)} onProblem={failed} /> : some && <Button dense quiet onClick={() => setAdding(true)}>A number here comes from a sheet</Button>}
    </div>
  );
}

/** The person says which number of which sheet stands here. */
function Add({ target: to, onDone, onProblem }: { target: string; onDone: () => void; onProblem: (cause: unknown) => void }) {
  const [chosen, setChosen] = useState<string | null>(null), [written, setWritten] = useState("");
  const choices = Object.entries(links().sheets).flatMap(([key, sheet]) => sheet.cells.map((c) => ({ id: JSON.stringify([key, c.at]), label: `${c.value} (${[c.row, c.column].filter(Boolean).join(", ")}; ${sheet.title})`, key, title: sheet.title, cell: c })));
  const it = choices.find((c) => c.id === chosen);
  return (
    <form className="link-add" onSubmit={(e) => { e.preventDefault(); if (it && written.trim()) void put({ target: to, sheet: it.key, title: it.title, cell: { at: it.cell.at, row: it.cell.row, column: it.cell.column }, written: written.trim() }).then(onDone, onProblem); }}>
      <Select label="The number in the sheet" value={chosen} placeholder="Choose…" choices={choices} onChange={(id) => { setChosen(id); setWritten(choices.find((c) => c.id === id)?.cell.value ?? ""); }} />
      <Field label="As it is written here" value={written} onChange={setWritten} />
      <Button dense type="submit" ink disabled={!it || !written.trim()}>Remember</Button>
      <Button dense quiet onClick={onDone}>Cancel</Button>
    </form>
  );
}
