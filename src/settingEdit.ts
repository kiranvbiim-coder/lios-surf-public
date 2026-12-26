import { brandValue } from "./brand";
import { isSecret } from "./settingGroups";
import { ux } from "./uxText";

/** What a text field of the All-settings list shows for a value: display only, in `brandValue` words. */
export const shownText = (value: unknown): string => brandValue(String(value ?? ""));

/** What leaving a text field saves. The field shows `shown` (the stored value in brand words), so a value is written only when the person
 *  actually typed in it and the result differs from what was shown: leaving the field untouched never writes the shown words back as if
 *  they were the stored value. The returned value is exactly what was typed. */
export function textToSave(touched: boolean, shown: string, typed: string): { value: string } | null {
  return touched && typed !== shown ? { value: typed } : null;
}

/** What leaving a number box saves: `undefined` nothing, a number, or `null` for an emptied box, which puts the setting back to its default.
 *  `current` is `null` while the setting has no value: its box stands empty, and leaving it so saves nothing (`Number(null)` is 0). */
export function numberToSave(current: number | null, typed: string): number | null | undefined {
  if (typed.trim() === "") return current === null ? undefined : null;
  return Number(typed) === current ? undefined : Number(typed);
}

/** What an empty number box says: these are the settings whose missing number means no limit. */
export const emptyNumber = (k: string): string => (["session.maxCost", "session.warnCost"].includes(k) ? ux.usageEmptyHint : "Not set");

/** A saved key as the window has it: that it is there, and for a list of services which ones. */
interface Kept { saved: true; names?: string[] }
const isSet = (value: unknown): boolean => (typeof value === "object" && value !== null ? Object.keys(value).length > 0 : !!value);
/** What stands where a key would be. */
export const keyHint = (value: unknown): string => (isSet(value) ? "Set (hidden)" : "Not set");
/** The line under the keys of several services: they are one setting, so they go together. */
export const keptFor = (value: unknown): string | null => { const names = (value as Kept | null)?.names; return names?.length ? `Saved for ${names.join(", ")}. Remove takes away all of them.` : null; };
/** What the page keeps of a setting it has just saved: of a key nothing but what the app itself would say of it. */
export const onScreen = (k: string, value: unknown): unknown => (!isSecret(k) || !isSet(value) ? value : typeof value === "object" && !Array.isArray(value) ? { saved: true, names: Object.keys(value as object) } : { saved: true });
