import { tooSmall, tooSmallWords } from "./modelSize";
import type { AccountCard, ModelChoice } from "./ipc";
import type { Choice } from "./kit/Select";

export const modelKey = (m: { provider: string; id: string }) => `${m.provider}/${m.id}`;

/** Every model that can be used, under the name of who provides it. The provider's own name for a model is a second line only where two would read the same; the search always knows it. */
export function modelChoices(models: ModelChoice[], cards: Pick<AccountCard, "id" | "title">[]): Choice[] {
  const provider = (id: string) => cards.find((c) => c.id === id)?.title.replace(/^Sign in with /, "").replace(/ API key$/, "") ?? id.replace(/(^|[-_])(\w)/g, (_, gap: string, c: string) => `${gap ? " " : ""}${c.toUpperCase()}`);
  const seen = new Map<string, number>();
  for (const m of models) { const k = `${m.provider}\n${m.name}`; seen.set(k, (seen.get(k) ?? 0) + 1); }
  // One block for each provider, in the order the engine names them; models keep their order inside.
  const groups = new Map<string, Choice[]>();
  for (const m of models) {
    const group = provider(m.provider);
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push({ id: modelKey(m), label: m.name || m.id, detail: tooSmall(m.contextWindow) ? tooSmallWords(m.contextWindow!) : seen.get(`${m.provider}\n${m.name}`)! > 1 ? m.id : undefined, disabled: tooSmall(m.contextWindow) || undefined, group, words: `${m.provider} ${m.id}` });
  }
  return [...groups.values()].flat();
}

/** The model a chosen key stands for: a model's own name may hold more slashes. */
export const modelOfKey = (key: string): [provider: string, id: string] => { const at = key.indexOf("/"); return [key.slice(0, at), key.slice(at + 1)]; };
