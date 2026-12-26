// The host holds the recording (src-tauri/src/listen.rs). This is what the window knows of it, and its answer when the host asks whether it is still there.
import { useSyncExternalStore } from "react";
import { quiet } from "../failed";
import { invoke } from "../host";

export interface Kept { name: string; made: number; bytes: number; broken: boolean; words: boolean; /** Set when the sound is deleted and the words are kept. */ seconds: number | null }
export interface Words { language: string; seconds: number; lines: { at: number; text: string }[] }
/** The languages this computer makes words in by itself; empty where it makes none. */
export interface Ways { languages: string[]; installed: string[] }
export const wordsWays = () => invoke<Ways>("words_ways");
export const fetchLanguage = (language: string) => invoke<void>("words_get", { language });
export const makeWords = async (name: string, language: string) => { await invoke<void>("words_make", { name, language }); await lookAtRecordings(); };
export const readWords = (name: string) => invoke<Words | null>("words_read", { name });
export const stopWords = () => invoke<void>("words_stop");
export interface Recordings { running: { since: number; lengthMs: number } | null; heard?: { silent: boolean; level: number }; kept: Kept[]; /** Why the last one ended. */ ended: string | null }

let now: Recordings = { running: null, kept: [], ended: null };
const hearing = new Set<() => void>();
const set = (part: Partial<Recordings>) => { now = { ...now, ...part }; for (const hear of hearing) hear(); };
export const recordingsNow = () => now;
export const lookAtRecordings = async (): Promise<void> => set(await invoke<Omit<Recordings, "ended">>("listen_state"));
const look = () => void lookAtRecordings().catch(quiet("the list is read again at the next opening"));

/** False: the person said no in the computer's own box. */
export const startRecording = async (minutes: number): Promise<boolean> => {
  if (dictating) throw new Error("Dictation or live voice is using the microphone. End it first.");
  set({ ended: null }); const went = await invoke<boolean>("listen_start", { minutes }); await lookAtRecordings(); return went; };
export const stopRecording = () => invoke<void>("listen_stop");
export const moreTime = async () => { await invoke<void>("listen_more"); await lookAtRecordings(); };
export const deleteRecording = async (name: string, keepWords = false) => { await invoke<void>("listen_delete", { name, keepWords }); await lookAtRecordings(); };
export const playRecording = (name: string) => invoke<void>("listen_play", { name });

/** Dictation or live voice has the microphone: then no recording starts, and the other way round. */
let dictating = false;
export const setDictating = (on: boolean) => { dictating = on; };
let heard = false;
/** Once, when the window stands. */
export function hearRecording(): void {
  if (heard) return;
  heard = true;
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    await listen("listen-ask", () => void invoke<{ silent: boolean; level: number }>("listen_alive").then((heard) => set({ heard })).catch(quiet("asked again in ten seconds")));
    await listen<string>("listen-ended", (e) => { set({ ended: e.payload }); look(); });
    look();
  }).catch(quiet("there is no host in this window, so nothing records"));
}

export const useRecordings = (): Recordings => useSyncExternalStore((hear) => { hearing.add(hear); return () => { hearing.delete(hear); }; }, recordingsNow);
