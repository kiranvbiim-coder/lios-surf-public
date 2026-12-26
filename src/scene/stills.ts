import type { SceneState } from "./pose";
import rest from "./stills/rest.jpg"; import write from "./stills/write.jpg"; import work from "./stills/work.jpg"; import ask from "./stills/ask.jpg"; import done from "./stills/done.jpg"; import fault from "./stills/fault.jpg"; import paused from "./stills/paused.jpg";
/** One picture for each state, drawn by the scene itself: until it is ready, and where there is no WebGL. Made anew with scripts/scene/stills.ts. */
export const stills: Record<SceneState, string> = { rest, write, idle: work, sent: work, work, ask, done, fault, paused };
