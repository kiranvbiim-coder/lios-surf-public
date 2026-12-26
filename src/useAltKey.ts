import { useEffect, useRef } from "react";

/** Alt and one letter, from anywhere in the window. By the letter, or by its place: on a Mac Option and a letter write a sign. In a field with words in it the sign is written. `null`: there is nothing to do now. */
export function useAltKey(code: `Key${string}`, act: (() => void) | null): void {
  const last = useRef(act);
  last.current = act;
  const on = act !== null;
  useEffect(() => {
    if (!on) return;
    const hear = (e: KeyboardEvent) => {
      if ((e.code !== code && e.key.toLowerCase() !== code.slice(3).toLowerCase()) || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
      const at = e.target as { value?: unknown } | null;
      if (typeof at?.value === "string" && at.value !== "") return;
      e.preventDefault();
      if (!e.repeat) last.current?.();
    };
    window.addEventListener("keydown", hear);
    return () => window.removeEventListener("keydown", hear);
  }, [code, on]);
}
