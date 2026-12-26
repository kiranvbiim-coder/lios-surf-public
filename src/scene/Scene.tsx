import { useLayoutEffect, useRef } from "react";
import { Engine, type SceneMotion } from "./engine";
import type { Cover, ScenePlace, SceneState } from "./pose";
import "./scene.css";

export interface SceneProps {
  state: SceneState;
  /** Where the camera stands; by itself it follows the state. A chat that is open but quiet is `state="rest" place="frame"`. */
  place?: ScenePlace;
  /** Count it up at each new step of the work: the light runs through the land again for some seconds. */
  step?: number;
  /** 0 to 1: how much has been written, or how loud the voice is. */
  level?: number;
  /** The body of the frame (without its tab part), in pixels of the scene. Not needed when the frame is drawn by src/shell/Outline.tsx: it is heard. */
  cover?: Cover | null;
  /** Only to say something else than the person's setting, which stands on <html> as `data-motion`. */
  motion?: SceneMotion;
  /** The first start of the program. Read once. */
  opening?: boolean;
  /** Practice page and tests only: runs without the keyboard's window, and hands out the engine. */
  practice?: (engine: Engine) => void;
}
/** The place the program stands in. Nothing but decoration: what it says is always said in words too. */
export function Scene({ state, place, step, level = 0, cover = null, motion, opening = false, practice }: SceneProps) {
  const host = useRef<HTMLDivElement>(null), engine = useRef<Engine | null>(null), told = { state, place, step, level, cover, motion };
  const first = useRef({ told, opening, practice }); first.current.told = told;
  useLayoutEffect(() => { const { told: t, opening: o, practice: p } = first.current, e = new Engine(host.current!, t, o, !!p); engine.current = e; p?.(e); return () => { engine.current = null; e.free(); }; }, []);
  useLayoutEffect(() => { engine.current?.tell(told); });
  return <div ref={host} className="scene" aria-hidden="true" />;
}
