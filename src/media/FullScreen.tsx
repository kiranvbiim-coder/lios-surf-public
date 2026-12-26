import { useRef, type ReactNode } from "react";
import { Button } from "../kit/parts";
import "./media.css";

/** A picture or a video with a press that gives it the whole screen. Esc brings the window back. */
export function FullScreen({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div className="media-screen" data-added="">
      {/* Where the window cannot do it, nothing happens and the picture stays where it is. */}
      <Button quiet dense onClick={() => void box.current?.requestFullscreen?.().catch(() => undefined)}>Full screen</Button>
      <div ref={box}>{children}</div>
    </div>
  );
}
