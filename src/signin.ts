import { useSyncExternalStore } from "react";
import { IDLE, reduceSignIn, type SignInEvent, type SignInView } from "./signinLogic";

/** One shared view of the sign-in, fed by the app host's `signin` events, so the Account window, the banner and the toast agree. */
let view: SignInView = IDLE;
const subs = new Set<() => void>();
const connectedListeners = new Set<(e: Extract<SignInEvent, { state: "connected" }>) => void>();
let started = false;

function set(next: SignInView) {
  view = next;
  subs.forEach((s) => s());
}

export async function initSignIn(): Promise<void> {
  if (started) return;
  started = true;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<SignInEvent>("signin", (e) => {
      set(reduceSignIn(view, e.payload));
      if (e.payload.state === "connected") connectedListeners.forEach((f) => f(e.payload as Extract<SignInEvent, { state: "connected" }>));
    });
  } catch {
    started = false; // not inside the app window (a plain browser preview)
  }
}

export function useSignIn(): SignInView {
  return useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => view, () => view);
}

/** What was said of a sign-in that is over goes. One that still waits for the browser stays: somebody is at it. */
export function dismissSignIn() { if (view.phase !== "waiting") set(IDLE); }
export function onConnected(f: (e: Extract<SignInEvent, { state: "connected" }>) => void): () => void {
  connectedListeners.add(f);
  return () => connectedListeners.delete(f);
}
