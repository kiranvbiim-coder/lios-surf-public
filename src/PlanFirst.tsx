import { useEffect, useState } from "react";
import { humanErrorOr } from "./humanError";
import type { Turn } from "./chatState";
import { getPlanFirst, setPlanFirst } from "./ipc";
import { Button } from "./kit/parts";
import { isPlan } from "./planShape";
import { wish } from "./shell/wish";
import { untilKnown } from "./unknown";

/** What is sent when the person says yes to the plan. */
export const DO_IT = "Do it.";

/** Whether the AI only plans now, as the host says it; read again after every change of what the AI may do. `choose` puts it on or off. */
export function usePlanFirst(): { on: boolean; /** the host has said so */ known: boolean; choose: (on: boolean) => Promise<void> } {
  const [said, setOn] = useState<boolean | null>(null), on = said === true;
  useEffect(() => {
    let end = () => {};
    const read = () => { end(); end = untilKnown(getPlanFirst, setOn, () => setOn(null)); };
    read(); window.addEventListener("lios-control-changed", read);
    return () => { end(); window.removeEventListener("lios-control-changed", read); };
  }, []);
  return { on, known: said !== null, choose: async (next) => { await setPlanFirst(next); window.dispatchEvent(new Event("lios-control-changed")); } };
}

/** How often the person had spoken in each chat when it was first seen while planning: what was answered before is no plan of this time. Kept over a restart. */
const MARKS = "lios-plan-marks";
const marks = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(MARKS) ?? "{}") as Record<string, number>; } catch { return {}; } };

/** Over the message box while the AI only plans. "Change it" stands there after any answer of this planning, "Do it" only after one with numbered steps. */
export function PlanFirst({ chat, turns, busy, ready, onSend, onProblem }: { chat: string | null; turns: Turn[]; busy: boolean; /** the chat is read whole */ ready: boolean; onSend: (words: string) => void; onProblem: (words: string) => void }) {
  const { on, known, choose } = usePlanFirst(), [going, setGoing] = useState(false);
  useEffect(() => { if (known && !on) localStorage.removeItem(MARKS); }, [known, on]);
  if (!on) return null;
  const said = turns.filter((t) => t.role === "user").length;
  let mark = chat ? marks()[chat] : undefined;
  if (chat && ready && mark === undefined) localStorage.setItem(MARKS, JSON.stringify({ ...marks(), [chat]: (mark = said) }));
  // Only the answer to the last thing the person said, and said while planning.
  const asked = turns.findLastIndex((t) => t.role === "user");
  const answers = !busy && mark !== undefined && said > mark ? turns.slice(asked + 1).filter((t) => t.role === "assistant") : [];
  const planned = answers.some((t) => isPlan(t.text));
  const end = async (words?: string) => { setGoing(true); try { await choose(false); if (words) onSend(words); } catch (e) { onProblem(humanErrorOr(e, "That did not work. Try again.")); } finally { setGoing(false); } };
  return (
    <div className="banner" role="status" data-added="" data-testid="plan-first">
      Plan first: nothing is changed until you say so.{" "}
      {planned && <Button dense disabled={busy || going} onClick={() => void end(DO_IT)}>Do it</Button>}{" "}
      {answers.length > 0 && <Button dense disabled={going} data-added="" onClick={() => wish("in-box", "Change the plan: ")}>Change it</Button>}{" "}
      <Button dense quiet disabled={going} onClick={() => void end()}>Stop planning, allow changes</Button>
    </div>
  );
}
