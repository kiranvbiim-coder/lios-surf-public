import { tell } from "../failed";
import { type ReactNode } from "react";
import { useWindowState } from "./windowChrome";

/** The host lays Windows 11's snap choices over the button with this name (src-tauri/src/window_chrome.rs). */
export const SNAP_BUTTON = "window-maximize";

const act = (what: "minimize" | "toggleMaximize" | "close") => () => void import("@tauri-apps/api/window").then(({ getCurrentWindow }) => getCurrentWindow()[what]()).catch(tell("The window did not answer."));
const Glyph = ({ children }: { children: ReactNode }) => <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" aria-hidden="true" focusable="false">{children}</svg>;

/** Minimize, maximize and close on Windows, where the page draws the title bar. As in every Windows program they are not on the Tab path (Alt+F4, Win+arrows). */
export function WindowButtons() {
  const { os, maximized } = useWindowState();
  if (os !== "windows") return null;
  const middle = maximized ? "Restore" : "Maximize";
  return (
    <div className="window-buttons">
      <button type="button" tabIndex={-1} aria-label="Minimize" onClick={act("minimize")}><Glyph><path d="M0 5.5h10" /></Glyph></button>
      <button type="button" tabIndex={-1} id={SNAP_BUTTON} aria-label={middle} onClick={act("toggleMaximize")}>
        <Glyph>{maximized ? <><path d="M.5 2.5h7v7h-7z" /><path d="M2.5 2.5v-2h7v7h-2" /></> : <path d="M.5.5h9v9h-9z" />}</Glyph>
      </button>
      <button type="button" tabIndex={-1} className="close" aria-label="Close" onClick={act("close")}><Glyph><path d="m.5.5 9 9M9.5.5l-9 9" /></Glyph></button>
    </div>
  );
}
