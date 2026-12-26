import { choiceValue, fieldError, type FormField, type HtmlForm, type HtmlFormValue, textValue } from "./vendor/omp-form/form";

/** What the person has put into one field so far. */
export interface Given { checked: ReadonlySet<number>; other: string; otherOn: boolean; text: string }
export type FormData = Record<string, HtmlFormValue>;

/** The form as it comes: what the AI recommends is chosen already, prefilled text stands in its box. */
export const first = (form: HtmlForm): Given[] => form.fields.map((f) => ({ checked: new Set(f.kind === "choice" ? f.options.flatMap((o, i) => (o.checked ? [i] : [])) : []), other: "", otherOn: false, text: f.kind === "text" ? f.value : "" }));

/** A press on an option: one of several takes the place of the last, any of several goes on and off. */
export function picked(field: FormField, now: Given, option: number): Given {
  if (field.kind !== "choice" || field.options[option]?.disabled) return now;
  if (!field.multi) return { ...now, checked: new Set([option]), otherOn: false };
  const checked = new Set(now.checked);
  if (!checked.delete(option)) checked.add(option);
  return { ...now, checked };
}

/** The person's own words beside the options: chosen as soon as there are some; of one-of questions they take the place of the option. */
export function ownWords(field: FormField, now: Given, text: string): Given {
  const otherOn = text.trim() !== "";
  return { ...now, other: text, otherOn, checked: otherOn && field.kind === "choice" && !field.multi ? new Set() : now.checked };
}

export const valueOf = (field: FormField, given: Given): HtmlFormValue | undefined => (field.kind === "text" ? textValue(field, given.text) : choiceValue(field, given.checked, given.otherOn ? given.other : undefined));
const blank = (v: HtmlFormValue | undefined) => v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Why an answer does not keep to what was asked. It is said and never holds the answer back, as in the engine's own form. */
export function complaint(field: FormField, given: Given, left: boolean): string | undefined {
  const value = valueOf(field, given);
  return blank(value) && !left ? undefined : fieldError(field, value);
}

/** Named fields with an answer that keeps to the rules, and how many there are. */
export function progress(form: HtmlForm, given: Given[]): { done: number; of: number } {
  const named = form.fields.map((f, i) => ({ f, g: given[i] })).filter(({ f }) => f.name && (f.kind === "text" || f.other || f.options.some((o) => !o.disabled)));
  return { done: named.filter(({ f, g }) => { const v = valueOf(f, g); return !blank(v) && !fieldError(f, v); }).length, of: named.length };
}

/** The engine refuses a whole form for own words that are an option's own value: one that is off, or one that is chosen already. */
function sendable(field: FormField, given: Given): Given {
  if (field.kind !== "choice" || !given.otherOn) return given;
  const same = field.options.map((o, i) => ({ ...o, i })).filter((o) => o.value === given.other.trim());
  if (same.some((o) => !o.disabled && given.checked.has(o.i))) return { ...given, otherOn: false };
  return same.length > 0 && same.every((o) => o.disabled) ? { ...given, other: `"${given.other.trim()}"` } : given;
}

/** What goes back to the engine, by name: only names the form has, in the shapes it takes (rpc-mode.ts parseFormDialogResponse). */
export function answers(form: HtmlForm, given: Given[]): FormData {
  const data: FormData = Object.create(null);
  form.fields.forEach((f, i) => { const v = f.name ? valueOf(f, sendable(f, given[i])) : undefined; if (v !== undefined) data[f.name] = v; });
  return data;
}

/** The option a digit key means, or null: only those that can be chosen are counted, as they are numbered on the screen. */
export function digitOption(field: FormField, key: string): number | null {
  if (field.kind !== "choice" || !/^[1-9]$/.test(key)) return null;
  return field.options.flatMap((o, i) => (o.disabled ? [] : [i]))[Number(key) - 1] ?? null;
}
