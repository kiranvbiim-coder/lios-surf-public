import { open as realOpen, save as realSave } from "@tauri-apps/plugin-dialog";

// The operating system's file chooser cannot be reached from a page. In a test build only (VITE_LIOS_TEST_BRIDGE is
// set by `scripts/tauri-build.mjs --bridge` and is absent from shipping builds, so this branch is removed there), a
// script may queue the answers a person would pick; everything else about the flow is unchanged.
type Answers = { __lios_answers?: (string | null)[] };
const queued = (): string | null | undefined => {
  if (!import.meta.env.VITE_LIOS_TEST_BRIDGE) return undefined;
  const q = (window as unknown as Answers).__lios_answers;
  return q && q.length ? q.shift() : undefined;
};

export const open: typeof realOpen = (async (options?: Parameters<typeof realOpen>[0]) => {
  const answer = queued();
  return answer === undefined ? realOpen(options) : answer;
}) as typeof realOpen;

export const save: typeof realSave = (async (options?: Parameters<typeof realSave>[0]) => {
  const answer = queued();
  return answer === undefined ? realSave(options) : answer;
}) as typeof realSave;
