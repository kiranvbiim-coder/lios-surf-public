import { useLayoutEffect, useSyncExternalStore } from "react";

/** The light of a folder: which colour the place, the chosen line and everything that shines have while its chats are open. Chosen in the folder's menu, kept on this computer;
 *  tokens.css knows the colours (`data-light` on <html>). Amber still means "needs your yes" and grey "something failed", in every light. */
export const LIGHTS = [{ id: "aurora", label: "Green" }, { id: "violet", label: "Violet" }, { id: "indigo", label: "Indigo" }, { id: "rose", label: "Rose" }, { id: "bone", label: "Bone" }] as const;
export type Light = (typeof LIGHTS)[number]["id"];

const KEY = "lios-lights";
const subs = new Set<() => void>();
const kept = (): Record<string, unknown> => { try { const all: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}"); return all && typeof all === "object" ? all as Record<string, unknown> : {}; } catch { return {}; /* a damaged value: every folder is green again */ } };
export const lightOf = (folder: string | null): Light => { const mine = folder && kept()[folder]; return LIGHTS.find((l) => l.id === mine)?.id ?? "aurora"; };
export function setLight(folder: string, light: Light): void {
  const { [folder]: _was, ...rest } = kept(), next = light === "aurora" ? rest : { ...rest, [folder]: light };
  if (Object.keys(next).length > 0) localStorage.setItem(KEY, JSON.stringify(next)); else localStorage.removeItem(KEY);
  subs.forEach((s) => s());
}
export const useLight = (folder: string | null): Light => useSyncExternalStore((cb) => { subs.add(cb); return () => subs.delete(cb); }, () => lightOf(folder), () => "aurora");

/** Puts the light of the open folder on the window. */
export function useFolderLight(folder: string | null): void {
  const light = useLight(folder);
  useLayoutEffect(() => { if (light === "aurora") delete document.documentElement.dataset.light; else document.documentElement.dataset.light = light; }, [light]);
}
