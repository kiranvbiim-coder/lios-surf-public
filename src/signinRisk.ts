/** F23: what the person reads and agrees to before the first sign-in with a plan, per company. The owner approved these words in mock-up v7; docs/AI-SIGN-IN-WORDS.md gives them to the lawyer. */
import type { AccountCard, SigninTerms } from "./ipc";

export const RISK_WORDS = "Your words go to the company you choose. Signing in with a plan is at your own risk; that company may not allow it in other apps.";
/** Raise when the words change: everyone is asked again. */
export const RISK_VERSION = 1;

/** A plan sign-in: every card that does not sign in with a key, and the ones the engine itself calls "at your own risk". */
export const isPlan = (c: Pick<AccountCard, "group" | "title">): boolean => c.group !== "key" || /own risk/i.test(c.title);
export const mustAsk = (c: Pick<AccountCard, "id" | "group" | "title">, terms: Pick<SigninTerms, "agreed">): boolean => isPlan(c) && terms.agreed[c.id]?.words !== RISK_VERSION;
