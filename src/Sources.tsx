import { useMemo, useState } from "react";
import { ofTheWeb, restsOn, type WebSource } from "./chat/webSteps";
import { brand } from "./brand";
import { tell } from "./failed";
import { type Source, openLink } from "./ipc";
import { shownAddress } from "./safeLink";

const keyOf = (s: Source) => (ofTheWeb(s) ? s.url! : `${s.name}\u0000${s.asOf ?? ""}`);
/** Dedupe by name and date, a page of the web by its address, in order of first use. */
export function uniqueSources(all: Source[]): Source[] {
  const seen = new Set<string>();
  return all.filter((s) => { const k = keyOf(s); if (seen.has(k)) return false; seen.add(k); return true; });
}

const niceDate = (d: string): string => {
  const t = /^\d{4}-\d{2}-\d{2}/.test(d) ? new Date(d.slice(0, 10) + "T00:00:00Z") : null;
  return t && !Number.isNaN(t.getTime()) ? t.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : d;
};

/** The host's line under an answer whose figures the Finance Suite did not work out (rule R12). Nothing without it. */
export function AnswerFooter({ text }: { text?: string }) {
  if (!text) return null;
  return <p className="answer-footer" data-testid="answer-footer">{text}</p>;
}

const site = (url: string) => new URL(url).hostname.replace(/^www\./, "");

/** One source. Where it leads is always in sight for a page of the web: its site beside the title, which anybody can write as they like. */
function Chip({ source: s, n }: { source: WebSource; n?: number }) {
  const web = ofTheWeb(s), shown = web ? shownAddress(s.url!) : undefined;
  const inner = <>{n !== undefined && <span className="source-n">{n}</span>}<span className="source-t">{web ? brand(s.name) : s.name}{s.asOf ? ` · ${niceDate(s.asOf)}` : ""}</span>{web && s.name !== shown && <span className="source-site">{site(s.url!)}</span>}</>;
  return (
    <li>
      {s.url
        ? <a className="source" href={s.url} title={shown} onClick={(e) => { e.preventDefault(); void openLink(s.url!).catch(tell("The page could not be opened.")); }}>{inner}</a>
        : <span className="source">{inner}</span>}
    </li>
  );
}

/** "Where this came from": what the Suite said its figures rest on, the pages the answer names and those that were read. What searches found besides is only counted until somebody asks. A link opens in the
 *  browser through the host. `numbered`: the numbers in the answer are those of its only search; else a page of the web has none, because nobody could tell what "[2]" means. */
export function SourceChips({ sources: all, answer = "", numbered = false, uncounted = false }: { sources: WebSource[]; answer?: string; numbered?: boolean; uncounted?: boolean }) {
  const [whole, setWhole] = useState(false), { rests, also } = useMemo(() => restsOn(all, answer, numbered), [all, answer, numbered]);
  if (all.length === 0) return null;
  const chip = (s: WebSource, i: number) => <Chip key={keyOf(s)} source={s} n={!ofTheWeb(s) ? i + 1 : numbered ? s.place : undefined} />;
  return (<>
    {rests.some(ofTheWeb) && <p className="sources-head" data-added="">Sources</p>}
    {rests.length > 0 && <ul className="sources" aria-label="Where this came from" data-testid="sources">{rests.map(chip)}</ul>}
    {also.length > 0 && <button type="button" className="sources-more" data-added="" aria-expanded={whole} onClick={() => setWhole(!whole)}>{uncounted ? "Also found (helpers may have read more)" : `Also found: ${also.length} ${also.length === 1 ? "page" : "pages"}`}</button>}
    {whole && also.length > 0 && <ul className="sources" aria-label="Also found" data-added="" data-testid="also-found">{also.map(chip)}</ul>}
  </>);
}
