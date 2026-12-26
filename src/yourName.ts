/** The person's own name, for the greeting. It stays on this computer: what they wrote, else the first name of the computer's account. */
import { useEffect, useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { quiet } from "./failed";

const KEY = "lios-your-name", MOST = 40, heard = new Set<() => void>();
let fromComputer: string | null = null, asked = false;
const tell = () => heard.forEach((f) => f());

/** An account's name all in capitals or all small is written as a name is: "QUINN" is "Quinn". One typed by the person stays as typed. */
export const asName = (word: string | undefined): string =>
  !word ? "" : word === word.toLocaleUpperCase() || word === word.toLocaleLowerCase() ? word.charAt(0).toLocaleUpperCase() + word.slice(1).toLocaleLowerCase() : word;

/** null: not chosen yet; "": the person wants no name said. */
const chosen = (): string | null => localStorage.getItem(KEY);
export const yourName = (): string => chosen() ?? fromComputer ?? "";
export function setYourName(name: string): void { localStorage.setItem(KEY, name.trim().slice(0, MOST)); tell(); }

export function useYourName(): { name: string; /** Nothing to say and nobody was asked. */ unknown: boolean } {
  const name = useSyncExternalStore((f) => { heard.add(f); return () => void heard.delete(f); }, yourName);
  useEffect(() => {
    if (asked || chosen() !== null) return;
    asked = true;
    void Promise.resolve(invoke<string | null>("account_name")).then((full) => { fromComputer = asName(full?.trim().split(/\s+/)[0]?.slice(0, MOST)) || null; tell(); }, quiet("the greeting then says no name"));
  }, []);
  return { name, unknown: !name && chosen() === null };
}
