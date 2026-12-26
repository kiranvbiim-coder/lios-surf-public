import { orElse } from "./failed";
import { useId, useRef, useState, useEffect } from "react";
import { accountKeep, accountResets, accountUsage, accountUseReset, pictureProviders, type AccountReset, type AccountUsage, type SignedIn } from "./ipc";
import { accountName, choice, limitWords, providerOf, resetQuestion, shownError, usageFor, usageLine } from "./accountsLogic";
import { setNamesHidden, useNamesHidden } from "./accountNames";
import { Badge, Bar, Button, Notice, Switch } from "./kit/parts";
import "./accounts.css";

/** What the providers said is left, asked for once for all accounts. */
export type Left = { state: "unasked" } | { state: "asking" } | { state: "failed"; why: string } | { state: "said"; at: number; usage: AccountUsage[]; resets: AccountReset[]; /** Who can make pictures; empty: none or not known. */ pictures?: string[] };

const FRESH_MS = 5 * 60_000;
let known: Extract<Left, { state: "said" }> | null = null;

/** Asked when the window opens with somebody signed in, and kept for five minutes; `ask` asks again. */
export function useLeft(anyConnected: boolean): { left: Left; ask: () => void } {
  const [left, setLeft] = useState<Left>(() => (known && Date.now() - known.at < FRESH_MS ? known : { state: "unasked" }));
  const latest = useRef(0);
  const ask = () => {
    const mine = ++latest.current;
    known = null; // until the new figures are read nothing old is offered again
    setLeft({ state: "asking" });
    // Without the saved resets the figures are still worth showing.
    Promise.all([accountUsage(), accountResets().catch(orElse([], "without the saved resets the figures are still worth showing")), pictureProviders().catch(orElse([], "nothing is then said about pictures"))]).then(([usage, resets, pictures]) => { known = { state: "said", at: Date.now(), usage, resets, pictures }; if (mine === latest.current) setLeft(known); }, (e) => { if (mine === latest.current) setLeft({ state: "failed", why: String(e) }); });
  };
  useEffect(() => { if (anyConnected && left.state === "unasked") ask(); }, [anyConnected]); // eslint-disable-line react-hooks/exhaustive-deps
  return { left, ask };
}

/** Above the providers: how fresh the figures are, and names hidden for a picture. */
export function AccountsHead({ left, onAsk }: { left: Left; onAsk: () => void }) {
  const hidden = useNamesHidden();
  return <>
    <div className="accounts-head">
      <span className="k-says" role="status">{left.state === "asking" ? "Asking what is left…" : left.state === "said" ? `Checked at ${new Date(left.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}` : ""}</span>
      <Button quiet disabled={left.state === "asking"} onClick={onAsk} data-testid="check-left">Check again</Button>
      <span className="accounts-hide">Hide names and amounts <Switch label="Hide names and amounts" on={hidden} onChange={setNamesHidden} /></span>
    </div>
    {left.state === "failed" && <Notice kind="warning">What is left could not be read. {shownError(left.why, hidden)}</Notice>}
  </>;
}

/** Only said to work "should": nothing has been made with it here yet. A ChatGPT sign-in goes by its plan; any other by the engine's list. */
export function picturesWords(usage: AccountUsage | null, listed = false): string | null {
  if (!usage?.pictures) return listed ? "Can make pictures: should work, not tried yet" : null;
  return usage.pictures === "no" ? "Can make pictures: no, not on the Free plan" : usage.pictures === "unknown" ? "Can make pictures: not known" : "Can make pictures: should work, not tried yet";
}

export function Limits({ usage, now, listed }: { usage: AccountUsage | null; now: number; /** The engine can make pictures with this provider. */ listed?: boolean }) {
  const pictures = picturesWords(usage, listed);
  return <>
    <LimitBars usage={usage} now={now} />
    {pictures && <span className="k-says account-says">{pictures}</span>}
  </>;
}

function LimitBars({ usage, now }: { usage: AccountUsage | null; now: number }) {
  const line = usageLine(usage);
  if (line) return <span className="k-says account-says" data-tone={usage?.signInAgain ? "bad" : undefined}>{line}</span>;
  return <div className="account-bars">{usage!.limits.map((l, i) => <Bar key={i} compact label={l.label} left={l.usedUp ? 0 : l.leftPercent} says={limitWords(l, now)} kind={l.usedUp ? "none" : l.leftPercent !== null && l.leftPercent <= 20 ? "low" : undefined} />)}</div>;
}

/** Before a reset is spent. The keyboard stands on "Keep it"; Escape closes the question and nothing else; kept, the keyboard goes back to the button that asked. */
function AskReset({ name, question, busy, onUse, onKeep }: { name: string; question: string; busy: boolean; onUse: () => void; onKeep: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector<HTMLElement>("[data-keep]")?.focus(); }, []);
  const keep = () => { const item = box.current?.parentElement; onKeep(); requestAnimationFrame(() => item?.querySelector<HTMLElement>("[data-reset-of]")?.focus()); };
  return (
    <div ref={box} className="account-ask" role="group" aria-label={`Use a saved reset of ${name}`} data-testid="reset-ask" onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.preventDefault(); e.stopPropagation(); keep(); } }}>
      <p>{question}</p>
      <Button disabled={busy} onClick={onUse}>{busy ? "Using it…" : "Use the reset"}</Button> <Button quiet disabled={busy} onClick={keep} data-keep="">Keep it</Button>
    </div>
  );
}

/** The accounts of one connected provider: who is signed in, which one this chat uses and how much each has left. */
export function AccountsView({ title, provider, accounts, kept, modelProvider, left, now, busy, hidden, spending, onKeep, onAskReset, onReset }: {
  title: string; provider: string; accounts: SignedIn[]; kept: number | null; modelProvider: string | null; left: Left; now: number; busy: boolean; hidden: boolean; spending: number | null;
  onKeep: (account: number | null) => void; onAskReset: (account: number | null) => void; onReset: (r: AccountReset) => void;
}) {
  const group = useId();
  const may = choice(accounts, provider, modelProvider);
  const known = kept !== null && accounts.some((a) => a.id === kept);
  return (
    <div className="accounts" data-testid={`accounts-${provider}`}>
      <div role={may === "choose" ? "radiogroup" : "list"} aria-label={may === "choose" ? `Which ${title} account this chat uses` : `${title} accounts`}>
        {may === "choose" && <label className="account-one"><input type="radio" className="k-dot" name={group} checked={!known} disabled={busy} onChange={() => onKeep(null)} /><span className="account-words"><span className="account-name">Choose by itself</span><span className="k-says">the next account goes on when one is at its limit</span></span></label>}
        {accounts.map((a, i) => {
          const name = accountName(a, i, hidden);
          const reset = left.state === "said" ? left.resets.find((r) => r.provider === provider && r.account === a.id) : undefined;
          const words = <span className="account-words"><span className="account-name">{name}</span>{a.active && <Badge kind="active">in use now</Badge>}{a.key && <Badge>key</Badge>}{a.detail && !hidden && <span className="k-says account-detail">{a.detail}</span>}</span>;
          return (
            <div key={a.id} role={may === "choose" ? undefined : "listitem"} className={may === "choose" ? "account-item" : "account-item plain"}>
              {may === "choose" ? <label className="account-one"><input type="radio" className="k-dot" name={group} checked={kept === a.id} disabled={busy || a.key} onChange={() => onKeep(a.id)} />{words}</label> : <div className="account-one">{words}</div>}
              {reset && spending !== a.id && <Button quiet dense disabled={busy} onClick={() => onAskReset(a.id)} data-reset-of={a.id}>Use a saved reset ({reset.ready})</Button>}
              {left.state === "said" && <Limits usage={usageFor(a, provider, left.usage)} now={now} listed={provider !== "openai-codex" && left.pictures?.includes(provider)} />}
              {reset && spending === a.id && (
                <AskReset name={name} question={resetQuestion(name, reset, now)} busy={busy} onUse={() => onReset(reset)} onKeep={() => onAskReset(null)} />
              )}
            </div>
          );
        })}
      </div>
      {may === "otherModel" && <p className="k-says">Choose a {title} model to say which of these accounts this chat uses.</p>}
    </div>
  );
}

export function Accounts({ card, title, accounts, kept, modelProvider, left, busy, onChanged, onReload }: { card: string; title: string; accounts: SignedIn[]; kept: number | null; modelProvider: string | null; left: Left; busy: boolean; onChanged: () => Promise<void>; onReload: () => void }) {
  const provider = providerOf(card), hidden = useNamesHidden();
  const [spending, setSpending] = useState<number | null>(null);
  const [working, setWorking] = useState(false);
  const [changing, setChanging] = useState(false); // the host takes up to 30 s; only the list waits, not the message box
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const act = (what: () => Promise<string | null>) => {
    setWorking(true); setSaid(null);
    what().then((text) => { if (text) setSaid({ ok: true, text }); return onChanged(); }).catch((e) => setSaid({ ok: false, text: String(e) })).finally(() => setWorking(false));
  };
  return <>
    <AccountsView title={title} provider={provider} accounts={accounts} kept={kept} modelProvider={modelProvider} left={left} now={Date.now()} busy={busy || working} hidden={hidden} spending={spending}
      onKeep={(account) => act(async () => { setChanging(true); try { await accountKeep(provider, account); } finally { setChanging(false); } return null; })}
      onAskReset={(a) => { setSaid(null); setSpending(a); }} onReset={(r) => act(async () => { // Used, refused or not known: what is offered next comes only from figures read anew, so one reset is never spent twice.
        try { await accountUseReset(r.provider, r.account); } finally { setSpending(null); onReload(); } return "The reset was used. The limits start fresh."; })} />
    {changing && <p className="k-says" role="status">Changing the account…</p>}
    {said && <Notice kind={said.ok ? "quiet" : "error"}>{said.ok ? said.text : shownError(said.text, hidden)}</Notice>}
  </>;
}
