import { tell } from "../../failed";
import { openLink } from "../../ipc";
import { Button } from "../../kit/parts";
import { safeUrl, shownAddress } from "../../safeLink";
import type { SpreadsheetContent } from "./model";
import { COLUMNS, isSourcesHead, SOURCES } from "./sources";

/** The web addresses the numbers name, for the person to open. They are strangers' text: only a plain web address becomes a button (safeLink), and it
 *  shows where it goes before it is pressed. */
export function sourcesOf(content: SpreadsheetContent): { cell: string; name: string; url: string }[] {
  const cells = content.sheets.find((s) => s.name === SOURCES)?.cells ?? {};
  return Object.keys(cells).flatMap((ref) => {
    const row = /^D(\d+)$/.exec(ref)?.[1], url = row === "1" || !row ? null : safeUrl(cells[ref]!.raw.trim());
    return isSourcesHead(COLUMNS.map((_c, i) => cells[`${String.fromCharCode(65 + i)}1`]?.raw ?? "")) && url?.startsWith("http") ? [{ cell: cells[`A${row}`]?.raw ?? "", name: cells[`C${row}`]?.raw ?? "", url }] : [];
  });
}

export function SourceList({ content }: { content: SpreadsheetContent }) {
  const found = sourcesOf(content);
  return <aside className="office-side" aria-label="Sources">
    {!found.length && <p>No web page to open yet. A figure from a filing names the filing beside it in the sheet; pages the AI reads are listed here.</p>}
    {found.map((s) => <div key={s.cell} className="office-change">
      <p>{s.cell} · {s.name}</p>
      <span>{shownAddress(s.url)}</span>
      <Button dense quiet onClick={() => void openLink(s.url).catch(tell("The page could not be opened."))}>Open</Button>
    </div>)}
  </aside>;
}
