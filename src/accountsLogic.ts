import { withoutNames } from "./accountNames";
import { moment, momentIn } from "./turnTook";
import type { AccountMove, AccountReset, AccountUsage, SignedIn, UsageLimit } from "./ipc";

/** What the Account window says about several accounts of one provider. Pure: no clicks, no clock of its own. */

/** Two ways to sign in can store their accounts under one provider. */
export const providerOf = (card: string): string => ({ "openai-codex-device": "openai-codex", "anthropic-long-lived": "anthropic" } as Record<string, string>)[card] ?? card;

export function accountName(a: SignedIn, at: number, hidden: boolean): string {
  if (hidden) return `Account ${at + 1}`;
  return a.label.trim() || (a.key ? `Key ${at + 1}` : `Account ${at + 1}`);
}

/** The engine's figures carry a name, not its number, for most providers: matched by number first, then by the name in the account's label or detail. */
export function usageFor<T extends { provider: string; account: number | null; who: string | null }>(a: SignedIn, provider: string, all: T[]): T | null {
  const mine = all.filter((u) => u.provider === provider);
  // A whole word of it: "one@…" is not "someone@…".
  const said = [a.label, a.detail, ...`${a.label} ${a.detail}`.split(/[\s(),;]+/)].map((w) => w.toLowerCase());
  return mine.find((u) => u.account === a.id) ?? mine.find((u) => u.account === null && u.who !== null && said.includes(u.who.toLowerCase())) ?? null;
}

/** "68 % left, new at 19:37". */
export function limitWords(l: UsageLimit, now: number): string {
  const left = l.usedUp ? "Used up" : l.leftPercent === null ? "No figure" : `${l.leftPercent}% left`;
  return l.resetsAt !== null && l.resetsAt > now && l.leftPercent !== 100 ? `${left}, new ${momentIn(l.resetsAt, now)}` : left;
}

/** One line about an account once its figures were asked for. */
export function usageLine(u: AccountUsage | null): string | null {
  if (u?.signInAgain) return "The provider no longer accepts this sign-in. Sign in again.";
  if (!u || u.limits.length === 0) return "This provider does not say how much is left.";
  return null;
}

export const resetQuestion = (name: string, r: AccountReset, now: number): string => {
  const lost = r.expiresAt ? Date.parse(r.expiresAt) : NaN;
  const one = r.ready === 1, until = Number.isFinite(lost) ? ` ${one ? "Unused, it lapses" : "The next one lapses"} ${moment(lost, now)}.` : "";
  return `Use ${one ? "the saved reset" : `one of the ${r.ready} saved resets`} of ${name}? Its limits start fresh now, and the reset is gone.${until}`;
};

/** Who the open chat's account can be chosen for: the engine keeps to one account only of the model in use, and only one signed in through the browser. */
export function choice(accounts: SignedIn[], provider: string, modelProvider: string | null): "choose" | "otherModel" | "none" {
  if (accounts.filter((a) => !a.key).length < 2) return "none";
  return provider === modelProvider ? "choose" : "otherModel";
}

export const shownError = (e: unknown, hidden: boolean): string => withoutNames(String(e).replace(/^Error: /, ""), hidden);

/** Behind "Why" in the chat: which account is at which limit until when, and who goes on. Asked for at that moment, so it speaks of now.
 *  Null when the providers say of nobody that a limit is used up: then the engine's own words stand. */
export function whyWords({ provider, accounts, usage, now, hidden, goesOn }: { provider: string; accounts: SignedIn[]; usage: AccountUsage[]; now: number; hidden: boolean; /** The model that goes on, when it is not another account of the same provider. */ goesOn?: string }): string | null {
  const known = accounts.map((a, i) => ({ a, name: accountName(a, i, hidden), limits: usageFor(a, provider, usage)?.limits ?? [] }));
  const full = known.flatMap(({ a, name, limits }) => { const at = limits.filter((l) => l.usedUp).sort((x, y) => (y.resetsAt ?? 0) - (x.resetsAt ?? 0))[0]; return at ? [{ id: a.id, words: `${name} has used up its ${limitName(at.label)}${at.resetsAt !== null && at.resetsAt > now ? `, which is new ${momentIn(at.resetsAt, now)}` : ""}.` }] : []; });
  if (full.length === 0) return null;
  const next = goesOn ? `${goesOn} goes on until then.` : known.filter(({ a }) => a.active && !full.some((f) => f.id === a.id)).map(({ name, limits }) => { const least = limits.filter((l) => l.leftPercent !== null).sort((x, y) => x.leftPercent! - y.leftPercent!)[0]; return `${name} answers now${least ? ` and has ${least.leftPercent}% of its ${limitName(least.label)} left` : ""}.`; })[0];
  return [...full.map((f) => f.words), next].filter(Boolean).join(" ");
}
/** Under the newest line that says a limit is used up: whose and the day it is new (no countdown, it can be weeks away), said as unknown where the
 *  company does not say; and a step that was under way is named, so that the person looks before going on. */
export function limitLine(why: string | null, unsure: string): string {
  const when = why === null ? "When it is new, the company does not say." : why.includes("which is new") ? why : `${why} When it is new, the company does not say.`;
  return unsure ? `${when} I do not know whether ${unsure} went through. Look before you try again.` : when;
}
/** "5 hours" is "5 hour limit"; a name that is more than a time stays. */
const limitName = (label: string): string => { const time = /^(\d+) (hour|day|week|month)s?$/i.exec(label); return time ? `${time[1]} ${time[2].toLowerCase()} limit` : /limit$/i.test(label) ? label : `${label} limit`; };

/** Why another account goes on, from what the host saw: which one could not answer and which one does now; with the figures also its limit, but only one that is known to be used up. */
export function movedWords({ move, accounts, usage, now, hidden }: { move: AccountMove; accounts: SignedIn[]; /** Null while they are still asked for. */ usage: AccountUsage[] | null; now: number; hidden: boolean }): string {
  const who = (id: number) => { const i = accounts.findIndex((a) => a.id === id); return i < 0 ? "An account that is signed out now" : accountName(accounts[i], i, hidden); };
  const from = accounts.find((a) => a.id === move.from), full = (from && usage ? usageFor(from, move.provider, usage)?.limits ?? [] : []).filter((l) => l.usedUp).sort((x, y) => (y.resetsAt ?? 0) - (x.resetsAt ?? 0))[0];
  const limit = full ? ` Its ${limitName(full.label)} is used up${full.resetsAt !== null && full.resetsAt > now ? `, new ${momentIn(full.resetsAt, now)}` : ""}.` : "";
  return `${who(move.from)} could not answer. ${who(move.to)} goes on.${limit}`;
}
