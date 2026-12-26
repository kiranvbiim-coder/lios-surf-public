import { humanErrorOr } from "./humanError";
import { useEffect, useState } from "react";
import { AccountsHead, Limits, useLeft } from "./Accounts";
import { useNamesHidden } from "./accountNames";
import { providerName } from "./fallbackLogic";
import { accountList, type SessionView, type UsedOnDay, usageDays } from "./ipc";
import { orElse } from "./failed";
import { Button, DataList, DataRow, Notice, Row, State, Tabs } from "./kit/parts";
import { Big } from "./pageParts";
import { Stats } from "./SessionStats";
import { answers, asked, type By, dayName, firstDay, lookBack, money, PLANS, type SignIns as Who, type Since, sums, tokens, total, years } from "./usageDaysLogic";

const PARTS = [{ id: "chat", label: "This chat" }, { id: "all", label: "All chats" }, { id: "year", label: "Your year" }] as const;
const SINCE = [{ id: "7", label: "7 days" }, { id: "30", label: "30 days" }, { id: "all", label: "All time" }] as const;
const BY = [{ id: "day", label: "By day" }, { id: "model", label: "By model" }, { id: "folder", label: "By folder" }] as const;

/** What the providers say is left of each sign-in, asked when the page opens. */
function SignIns({ onAccounts }: { onAccounts: () => void }) {
  const { left, ask } = useLeft(true), hidden = useNamesHidden(), now = Date.now();
  return (
    <section aria-label="What is left">
      <h3>What is left</h3>
      <AccountsHead left={left} onAsk={ask} />
      {left.state === "said" && (left.usage.length === 0
        ? <p className="k-says">No provider you are signed in to says what is left. <Button quiet dense onClick={onAccounts}>Accounts</Button></p>
        : left.usage.map((u, i) => <Row key={i} title={<>{providerName(u.provider)}{u.who && !hidden && <small> {u.who}</small>}</>}><Limits usage={u} now={now} /></Row>))}
    </section>
  );
}

/** The sums the app keeps of all its chats. */
export function AllChats({ used, accounts, now, start = "day" }: { used: UsedOnDay[]; accounts: Who; now: Date; start?: By }) {
  const [since, setSince] = useState<Since>("30"), [by, setBy] = useState<By>(start), hidden = useNamesHidden();
  const list = sums(used, by, firstDay(since, now), accounts), all = total(list), most = Math.max(1, ...list.map((s) => s.tokens));
  const paid = (s: typeof all) => (hidden ? "Hidden" : money(s));
  return <div className="k-stack">
    <Tabs label="Since when" tabs={SINCE} value={since} onChange={setSince} />
    {all.calls + all.side === 0 ? <State kind="empty" title="Nothing was used in this time" /> : <>
      <Big says={`${asked(all)}. ${paid(all)}.`}>{tokens(all.tokens)}</Big>
      <Tabs label="Sorted" tabs={BY} value={by} onChange={setBy} />
      <ul className="usage-rows" aria-label={BY.find((b) => b.id === by)!.label}>
        {list.map((s) => (
          <li key={s.name}>
            <strong>{by === "day" ? dayName(s.name) : s.name}</strong><span>{tokens(s.tokens)}</span>
            <svg viewBox="0 0 100 2" preserveAspectRatio="none" aria-hidden="true"><rect width={(100 * s.tokens) / most} height="2" /></svg>
            <small>{asked(s)}. {paid(s)}.</small>
          </li>
        ))}
      </ul>
      <p className="k-says">Every answer of every chat in this app, helpers too, each counted once. Small jobs are what the AI program asks a model for by itself, such as naming a chat. The AI program writes the list price of an answer also when a subscription covers it: that is what it would have cost, not a bill. Only these sums are kept, no words of a chat. Of a chat you delete, only its part of the day's total stays.</p>
    </>}
  </div>;
}

function All({ onAccounts }: { onAccounts: () => void }) {
  const [used, setUsed] = useState<UsedOnDay[] | null>(null), [accounts, setAccounts] = useState<Who>({}), [problem, setProblem] = useState<string | null>(null);
  const read = () => { setProblem(null); void usageDays().then(async (all) => {
      const ask = [...new Set(all.map((u) => u.provider))].filter((p) => p && !PLANS.includes(p));
      setAccounts(Object.fromEntries(await Promise.all(ask.map(async (p) => [p, await accountList(p).catch(orElse([], "without the sign-ins it is said that it is not known"))] as const))));
      setUsed(all);
    }).catch((e) => setProblem(humanErrorOr(e, "The usage could not be read."))); };
  useEffect(read, []);
  return <div className="k-stack" data-testid="usage-all">
    <SignIns onAccounts={onAccounts} />
    <section aria-label="What was used"><h3>What was used</h3>
      {problem ? <Notice kind="error" actions={<Button dense onClick={read}>Try again</Button>}>The chats could not be read. {problem}</Notice> : used === null ? <State kind="loading" title="Reading your chats…" rows={4} /> : <AllChats used={used} accounts={accounts} now={new Date()} />}
    </section>
  </div>;
}

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
/** One year of working with the AI, from the same sums. */
export function YearBack({ used, now }: { used: UsedOnDay[]; now: Date }) {
  const all = years(used), [year, setYear] = useState(all[0] ?? now.getFullYear()), back = lookBack(used, year);
  if (!back) return <State kind="empty" title="Nothing to look back on yet" says="Every day you ask the AI something counts." />;
  return <div className="k-stack" data-testid="year-back">
    {all.length > 1 && <Tabs label="Year" tabs={all.map((y) => ({ id: String(y), label: String(y) }))} value={String(year)} onChange={(y) => setYear(Number(y))} />}
    <Big says={`with the AI in ${year}. It gave ${answers(back.sum.calls)}.`}>{days(back.days)}</Big>
    <DataList label={`Your ${year}`}>
      <DataRow name="Longest row of days" value={days(back.row)} />
      <DataRow name="Fullest day" value={dayName(back.fullest.name)} says={answers(back.fullest.calls)} />
      <DataRow name="Model that answered most" value={back.model.name} says={answers(back.model.calls)} />
      {back.folder && <DataRow name="Folder you worked in most" value={back.folder.name} says={answers(back.folder.calls)} />}
      <DataRow name="Read and written" value={tokens(back.sum.tokens)} />
    </DataList>
    <p className="k-says">Counted on this computer from the chats of this app. It is sent nowhere.</p>
  </div>;
}
function Year() {
  const [used, setUsed] = useState<UsedOnDay[] | null>(null), [problem, setProblem] = useState<string | null>(null);
  const read = () => { setProblem(null); void usageDays().then(setUsed, (e) => setProblem(humanErrorOr(e, "The usage could not be read."))); };
  useEffect(read, []);
  return problem ? <Notice kind="error" actions={<Button dense onClick={read}>Try again</Button>}>The chats could not be read. {problem}</Notice> : used === null ? <State kind="loading" title="Reading your chats…" rows={4} /> : <YearBack used={used} now={new Date()} />;
}

export function UsagePage({ part, onPart, onAccounts, tick, view }: { part?: string; onPart: (part: string) => void; onAccounts: () => void; tick: number; view: SessionView | null }) {
  const shown = part === "all" || part === "year" ? part : "chat";
  return <div data-added=""><Tabs label="Usage" tabs={PARTS} value={shown} onChange={onPart} />{shown === "all" ? <All onAccounts={onAccounts} /> : shown === "year" ? <Year /> : <Stats tick={tick} view={view} />}</div>;
}
