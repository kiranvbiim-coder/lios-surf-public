// The one way a finance screen gets anything (docs/FINANCE.md): the button and the AI use the same call, the host starts
// the add-on, passes the one gate and keeps the keys. `tool` is the add-on's own name for it, `inputs` its own fields.
import { invoke } from "../host";

/** Where a number came from and how old it is. `asOf`: "2026-12-24", or with a time (ISO 8601). */
export interface Source { name: string; url: string; asOf: string }

export type Answer<T = unknown> =
  /** `note`: what the person must read beside the numbers: old, missing, estimated, two sources that disagree. */
  | { ok: true; data: T; source: Source[]; note?: string }
  /** Both in plain words: why not, and what the person can do now ("Add your Finnhub key in Settings"). */
  | { ok: false; reason: string; whatToDo: string };

/** Never rejects: a screen has one shape to show. The host command is `finance_call` (part J4). */
export async function finance<T = unknown>(tool: string, inputs: Record<string, unknown> = {}): Promise<Answer<T>> {
  try {
    const answer = await invoke<Answer<T>>("finance_call", { tool, inputs });
    if (answer.ok ? Array.isArray(answer.source) : typeof answer.reason === "string") return answer;
    return { ok: false, reason: "The finance add-on sent an answer LiOS cannot read.", whatToDo: "Try again. If it stays, restart LiOS." };
  } catch (cause) {
    return { ok: false, reason: cause instanceof Error ? cause.message : String(cause), whatToDo: "Try again." };
  }
}
