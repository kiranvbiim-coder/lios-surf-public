import { setAiPaused } from "../ipc";
import { ux } from "../uxText";
import "./pausedLine.css";

/** The AI is paused: said in words as the head of the message box, with the way on beside it. */
export function PausedLine({ stopping }: { stopping: boolean }) {
  return <div className="banner paused" role="status">{stopping ? ux.aiStopping : ux.aiPaused} <button className="link" onClick={() => void setAiPaused(false).then(() => window.dispatchEvent(new Event("lios-control-changed")))}>{ux.resume}</button></div>;
}
