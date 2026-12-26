import { useNamesHidden, withoutAmounts, withoutNames } from "./accountNames";
import { brand } from "./brand";
import { tell } from "./failed";
import { openLink } from "./ipc";
import { Markdown } from "./Markdown";
import { contextReport, forThisWindow, inColumns, isWritten } from "./reportText";
import { Meter } from "./SessionStats";
import { short } from "./statsRows";

/** What a typed command answered. */
/** Without names and amounts while they are hidden. */
function useSafe(text: string): string { const hidden = useNamesHidden(); return withoutAmounts(withoutNames(text, hidden), hidden); }

const visit = (url: string) => void openLink(url).catch(tell("The link could not be opened."));

export function CommandReport({ text }: { text: string }) {
  const shown = useSafe(brand(forThisWindow(text))), context = contextReport(shown);
  if (isWritten(shown)) return <div className="report written" data-testid="report"><Markdown text={shown} onLink={visit} /></div>;
  if (!context) return shown.includes("\n") ? <pre className={`report ${inColumns(shown) ? "columns" : ""}`} data-testid="report">{shown}</pre> : <p className="notice">{shown}</p>;
  const spare = (label: string) => label === "Free" || label === "Auto-compact buffer";
  const used = context.rows.filter((r) => !spare(r.label)).reduce((n, r) => n + r.tokens, 0);
  return (
    <div className="report" data-testid="report">
      <Meter name="Context window" used={`${short(used)} / ${short(context.window)}`} percent={context.percent} title={`${used.toLocaleString("en-US")} of ${context.window.toLocaleString("en-US")} tokens`} />
      <dl className="report-rows">
        {context.rows.map((r) => (
          <div key={r.label} data-spare={spare(r.label) || undefined}>
            <dt>{r.label}</dt>
            <dd className="report-share"><i style={{ width: `${Math.min(100, (r.tokens / context.window) * 100)}%` }} /></dd>
            <dd>{r.tokens.toLocaleString("en-US")}</dd>
            <dd className="fine">{((r.tokens / context.window) * 100).toFixed(1)}%</dd>
          </div>
        ))}
      </dl>
      {context.notes.map((n) => <p key={n} className="fine">{n}</p>)}
    </div>
  );
}
