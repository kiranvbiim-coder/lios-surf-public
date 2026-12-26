import { useEffect, useState } from "react";

/** The time now, told once a second on the second counted from `since`, and not at all while nobody can see the window. */
export function useSecond(since: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let t = 0;
    const tick = () => { window.clearTimeout(t); setNow(Date.now()); if (!document.hidden) t = window.setTimeout(tick, 1000 - ((Date.now() - since) % 1000)); };
    tick(); document.addEventListener("visibilitychange", tick);
    return () => { window.clearTimeout(t); document.removeEventListener("visibilitychange", tick); };
  }, [since]);
  return now;
}
