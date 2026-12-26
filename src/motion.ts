/** How much may move now: the person's choice (Settings, How it looks; `data-motion` on <html>), else "calm" where the computer asks for less movement.
 *  "full": everything. "calm": nothing travels, what comes and goes only fades. "off": it is simply there. */
export type Motion = "full" | "calm" | "off";
export function motionNow(): Motion {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return "full";
  const said = typeof document === "undefined" ? undefined : document.documentElement?.dataset?.motion;
  return said === "calm" || said === "off" ? said : window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "calm" : "full";
}
/** Nothing travels. */
export const stands = (): boolean => motionNow() !== "full";
