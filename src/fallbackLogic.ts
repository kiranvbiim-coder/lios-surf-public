import type { ModelChoice } from "./ipc";
import { moment } from "./turnTook";

/** The models that take over, in order, and the model of each kind of work: what the Models page reads and writes. The engine keeps them
 *  (`retry.fallbackChains`, `modelRoles`, `modelPresets`); nothing it understands and this page does not is ever lost by a change here. */

/** The kinds of work, in the engine's order. */
export const ROLES: [string, string, string][] = [
  ["default", "Main", "Answers you in the chat"],
  ["smol", "Fast", "Small jobs, where speed counts"],
  ["slow", "Thinking", "Hard problems"],
  ["vision", "Pictures", "Looks at images"],
  ["plan", "Planning", "Makes the plan before the work"],
  ["task", "Helpers", "The helpers a chat starts"],
  ["commit", "Commit messages", "Describes your changes"],
  ["tiny", "Titles", "Names chats"],
  ["memory", "Memory", "Keeps what was learned"],
  ["advisor", "Advisor", "Reviews the work"],
];
export const roleName = (role: string): string => ROLES.find((r) => r[0] === role)?.[1] ?? role;

export type Chains = Record<string, unknown>;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const recordOf = (v: unknown): Record<string, unknown> => (isRecord(v) ? v : {});
export const chainOf = (chains: Chains, role: string): string[] => { const c = chains[role]; return Array.isArray(c) ? c.filter((x): x is string => typeof x === "string") : []; };

/** The same settings with one list changed; an empty list goes away, as if it had never been made. `null` puts the setting back to its default. */
export function withChain(chains: Chains, role: string, chain: string[]): Chains | null {
  const next: Chains = { ...chains }; // every other list stays as it is written, in its place
  if (chain.length > 0) next[role] = chain; else delete next[role];
  return Object.keys(next).length > 0 ? next : null;
}

export function moved<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

const LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max", "auto"];
/** `provider/model:high` -> the model and how much it thinks. A model's own name can hold a colon. */
export function parts(selector: string): { model: string; level: string | null } {
  const at = selector.lastIndexOf(":");
  return at > 0 && LEVELS.includes(selector.slice(at + 1)) ? { model: selector.slice(0, at), level: selector.slice(at + 1) } : { model: selector, level: null };
}
export const idOf = (m: ModelChoice): string => `${m.provider}/${m.id}`;

const PROVIDERS: Record<string, string> = { "openai-codex": "ChatGPT", openai: "OpenAI", anthropic: "Claude", "github-copilot": "GitHub Copilot", google: "Google", "google-ai-ultra": "Google", "google-vertex": "Google Vertex", openrouter: "OpenRouter", "xai-oauth": "Grok", xai: "Grok", azure: "Azure", deepseek: "DeepSeek", groq: "Groq", mistral: "Mistral", moonshot: "Moonshot" };
/** What a person reads for a provider. */
export const providerName = (id: string): string => PROVIDERS[id] ?? id.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());
const wildcard = (selector: string): { provider: string; within: string } | null => { const m = /^([^/]+)\/(?:(.+)\/)?\*$/.exec(selector); return m && { provider: m[1], within: m[2] ?? "" }; };

/** Whose list it is: a kind of work, one model, or every model of a provider ("anthropic/*": "All Claude models"). */
export function keyName(key: string, models: ModelChoice[]): string {
  const all = wildcard(key);
  if (!all) return ROLES.some((r) => r[0] === key) ? roleName(key) : entryName(key, models).name;
  return `All ${providerName(all.provider)} models${all.within ? ` of ${providerName(all.within)}` : ""}`;
}

/** The list the engine takes for a model: its own, then its provider's (the narrowest), then the one of the main model. */
export function listFor(chains: Chains, model: string | null): string {
  if (model === null) return "default";
  const keys = Object.keys(chains).filter((k) => Array.isArray(chains[k]));
  const own = keys.find((k) => k.includes("/") && parts(k).model === model);
  const wide = keys.filter((k) => wildcard(k) && model.startsWith(k.slice(0, -1))).sort((a, b) => b.length - a.length)[0];
  return own ?? wide ?? "default";
}

/** A model that is not one of theirs: its own id as a name, never `provider/id`. */
const providerless = (model: string): string => { const at = model.indexOf("/"); return at > 0 ? `${model.slice(at + 1)} through ${providerName(model.slice(0, at))}` : model; };

/** What a person reads for an entry: the model's name, with its provider when two are called the same; the entry itself when it is not one of theirs. */
export function entryName(selector: string, models: ModelChoice[]): { name: string; known: boolean } {
  const { model, level } = parts(selector);
  const all = wildcard(model);
  if (all) return { name: `The same model at ${providerName(all.provider)}`, known: true };
  const m = models.find((x) => idOf(x) === model);
  const twins = m ? models.filter((x) => x.name === m.name).length > 1 : false;
  const name = m ? (twins ? `${m.name} through ${providerName(m.provider)}` : m.name) : providerless(model);
  return { name: level ? `${name}, thinking: ${level}` : name, known: m !== undefined };
}

/** The models that can still be added: not the first one, and none twice. */
export const addable = (models: ModelChoice[], chain: string[], first: string | null): ModelChoice[] =>
  models.filter((m) => idOf(m) !== first && !chain.some((c) => parts(c).model === idOf(m)));

export interface ModelSet { name: string; roles: Record<string, string> }
export function setsOf(value: unknown): ModelSet[] {
  return Object.entries(recordOf(value)).map(([name, set]) => ({
    name,
    roles: Object.fromEntries(Object.entries(recordOf(recordOf(set).modelRoles)).filter((e): e is [string, string] => typeof e[1] === "string")),
  }));
}

/** The engine takes a letter, then letters, digits, - and _: spaces become -, anything else is refused with words. */
export function setName(typed: string): { name: string } | { problem: string } {
  const name = typed.trim().replace(/\s+/g, "-");
  if (!name) return { problem: "Give the set a name first." };
  return /^[A-Za-z][A-Za-z0-9_-]*$/.test(name) ? { name } : { problem: "Begin with a letter, then use letters, digits and dashes only." };
}

/** The roles of a set as they are saved: the main model of the open chat, and every other kind of work that has its own. */
export const rolesToSave = (roles: Record<string, unknown>, main: string): Record<string, string> => ({
  ...Object.fromEntries(Object.entries(roles).filter((e): e is [string, string] => typeof e[1] === "string" && e[1] !== "")),
  default: main,
});

/** A line of the engine about models, in a person's words: `provider/id` becomes the model's name and `@1766412345000` a time of day. */
export function modelLineWords(text: string, models: ModelChoice[], now: number): string {
  return text
    .replace(/@(\d{13})\b/g, (_, at: string) => moment(Number(at), now))
    .replace(/[\w.-]+\/[\w./:@+-]*[\w+-]/g, (id) => entryName(parts(id).model, models).name);
}
