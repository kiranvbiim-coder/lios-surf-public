/** Said once after a run that did not end properly (src-tauri/src/crash_mark.rs): the support file is offered; nothing is ever sent. */
import { useEffect, useState } from "react";
import { quiet } from "./failed";
import { lastCloseFailed, makeSupportBundle } from "./ipc";

export function AfterCrash() {
  const [state, setState] = useState<"none" | "ask" | "making" | { said: string }>("none");
  useEffect(() => { void lastCloseFailed().then((failed) => { if (failed) setState("ask"); }, quiet("then nothing is said")); }, []);
  if (state === "none") return null;
  const make = () => { setState("making"); void makeSupportBundle().then((f) => setState({ said: `Saved in your ${f.folder} folder as ${f.fileName}. Nothing was sent.` }), (e) => setState({ said: String(e) })); };
  return (
    <div className="banner" role="status" data-testid="after-crash">
      {typeof state === "object" ? state.said : "LiOS-Surf was not closed properly the last time: it may have stopped by itself, or the computer was switched off. Your chats are kept."}{" "}
      {typeof state !== "object" && <button type="button" className="link" disabled={state === "making"} onClick={make}>{state === "making" ? "Making the file…" : "Make a support file"}</button>}{" "}
      <button type="button" className="link" onClick={() => setState("none")}>Dismiss</button>
    </div>
  );
}
