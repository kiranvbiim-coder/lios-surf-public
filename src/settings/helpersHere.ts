import { listModels, type ModelChoice } from "../ipc";
import { entryName, idOf, providerName } from "../fallbackLogic";
import type { Choice } from "../kit/Select";
import { loadLibrary } from "../libraryLogic";
import { useAlso } from "./shared";

/** The helpers there are, with what each is for. */
export const useHelpers = () => useAlso(async () => new Map(((await loadLibrary(null))?.items ?? []).filter((i) => i.kind === "agent" && !i.missing).map((i) => [i.name, i.description])), new Map<string, string>(), "the helpers named in the settings are still listed");
export const useModels = () => useAlso(listModels, [] as ModelChoice[], "without a chat no models are known yet");
/** The person's models under their providers. `now`: what is set; it stands in the list also where it is no single model of theirs. */
export const modelChoices = (models: ModelChoice[], now: string, first: Choice[]): Choice[] => [
  ...first,
  ...(now !== "" && !first.some((c) => c.id === now) && !models.some((m) => idOf(m) === now) ? [{ id: now, label: /^[[{]/.test(now) ? now : entryName(now, models).name, detail: "Set already" }] : []),
  ...[...models].sort((a, b) => providerName(a.provider).localeCompare(providerName(b.provider))).map((m) => ({ id: idOf(m), label: m.name, group: providerName(m.provider), words: idOf(m) })),
];
