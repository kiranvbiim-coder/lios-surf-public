// Takes one team off this computer: first the keys, then everything in its folder. A mark in the folder comes before the first step and goes with the
// last, so that a computer that stops in between finishes it at the next start, before anything of the team is opened.
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";

const MARK = "deleting";
export const erasing = (dir: string): boolean => existsSync(`${dir}/${MARK}`);
/** `forget`: the keys go from where they lie (Keychain, or the proof's file); it may be asked twice. If it can't, nothing has changed and the team goes on.
 *  `stop`: ends the program part and closes the store. */
export async function erase(dir: string, forget: () => Promise<void> | void, stop: () => Promise<void> = async () => {}): Promise<void> {
  const again = erasing(dir); writeFileSync(`${dir}/${MARK}`, "", { flush: true, mode: 0o600 });
  try { await forget(); } catch (e) { if (!again) rmSync(`${dir}/${MARK}`, { force: true }); throw e; }
  await stop();
  for (const f of readdirSync(dir)) if (f !== MARK) rmSync(`${dir}/${f}`, { recursive: true, force: true });
  rmSync(`${dir}/${MARK}`, { force: true });
}
