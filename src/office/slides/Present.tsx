import { useCallback, useEffect, useRef, useState } from "react";
import { IconButton } from "../../kit/parts";
import { quiet } from "../../failed";
import { SlideView } from "./SlideView";
import type { Extras, Slide } from "./model";

/** One slide at a time over the whole screen: → Space or a click goes on, ← goes back, Esc leaves. Taken from the old app (DeckObject.tsx, DeckPresenter). */
export function Present({ slides: all, extras, start: from, onClose }: { slides: Slide[]; extras: (id: string) => Extras; start: number; onClose: () => void }) {
  const frame = useRef<HTMLDivElement>(null);
  // Hidden slides are not shown to anybody; a deck of nothing but hidden ones is shown as it is.
  const open = all.filter((slide) => !extras(slide.id).hidden), slides = open.length ? open : all;
  const [index, setIndex] = useState(() => Math.max(0, Math.min(slides.length - 1, all.slice(0, from).filter((slide) => slides.includes(slide)).length)));
  const count = slides.length;
  const go = useCallback((step: number) => setIndex((at) => Math.min(count - 1, Math.max(0, at + step))), [count]);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const node = frame.current;
    node?.focus();
    // Where the window cannot take the whole screen, the slides still cover the window.
    void node?.requestFullscreen?.().catch(quiet("the slides still cover the window"));
    const onKey = (event: KeyboardEvent) => {
      // On one of the three buttons, Enter and Space are that button's.
      if ((event.key === "Enter" || event.key === " ") && event.target instanceof HTMLButtonElement) return;
      if (event.key === "Escape") close.current();
      else if (event.key === "ArrowRight" || event.key === "ArrowDown" || event.key === " " || event.key === "PageDown" || event.key === "Enter") go(1);
      else if (event.key === "ArrowLeft" || event.key === "ArrowUp" || event.key === "PageUp") go(-1);
      else if (event.key === "Home") setIndex(0);
      else if (event.key === "End") setIndex(count - 1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    const onFullscreen = () => { if (!document.fullscreenElement) close.current(); };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("fullscreenchange", onFullscreen);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("fullscreenchange", onFullscreen);
      if (document.fullscreenElement) void document.exitFullscreen().catch(quiet("it has already left the whole screen"));
    };
  }, [go, count]);
  const at = Math.min(index, count - 1);
  return (
    <div ref={frame} tabIndex={-1} className="slides-present" role="dialog" aria-modal="true" aria-label={`Presenting slide ${at + 1} of ${count}`} onClick={() => go(1)}>
      <SlideView slide={slides[at]!} extras={extras(slides[at]!.id)} />
      <div className="slides-present-keys" onClick={(event) => event.stopPropagation()}>
        <IconButton icon="arrowLeft" label="Previous slide" onClick={() => go(-1)} />
        <span role="status">{at + 1} / {count}</span>
        <IconButton icon="chevronRight" label="Next slide" onClick={() => go(1)} />
        <IconButton icon="x" label="Stop presenting" onClick={onClose} />
      </div>
    </div>
  );
}
