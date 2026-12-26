import { checkUpdate, fetchUpdate, installUpdate, restartApp } from "./ipc";
import { paperUnsaved } from "./office/unsaved";

const LOOKED = "lios.updateLooked", DAY = 86_400_000;
export const UNSAVED = "A sheet, document or presentation is not saved. Save it, then press again.";

export const dueToLook = (last: string | null, now: number): boolean => !(now - Number(last) < DAY);
/** Said no for now, or nothing newer: the next look is a day from here. */
export const looked = (now = Date.now()): void => { try { localStorage.setItem(LOOKED, String(now)); } catch { /* looked again at the next start */ } };

/** The daily look. The version that can be had, or null: also when it is not due yet, or nobody answers. */
export async function dailyLook(now = Date.now()): Promise<string | null> {
  let last: string | null = null;
  try { last = localStorage.getItem(LOOKED); } catch { /* then it is due */ }
  if (!dueToLook(last, now)) return null;
  const version = await checkUpdate();
  if (!version) looked(now);
  return version;
}

/** One press: fetch, check, put in place, open again. Nothing is replaced while a paper is unsaved; the host refuses while a chat works. */
export async function installAndOpenAgain(): Promise<void> {
  const keep = () => { if (paperUnsaved()) throw new Error(UNSAVED); };
  keep();
  await fetchUpdate();
  keep();
  await installUpdate();
  await restartApp();
}
