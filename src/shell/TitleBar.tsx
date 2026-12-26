import { type ReactNode } from "react";
import { WindowButtons } from "./WindowButtons";
import { useWindowState } from "./windowChrome";

/** The top 40 px of the window. Empty places move the window and zoom it on a double click (Tauri's drag regions); buttons in it stay buttons.
 *  macOS puts its three round buttons at the left (their place is kept free unless the window fills the screen), Windows gets ours at the right. */
export function TitleBar({ left, title, right }: { left?: ReactNode; title?: ReactNode; right?: ReactNode }) {
  useWindowState(); // the first import also writes the system's name on the page
  return (
    <div className="titlebar" data-tauri-drag-region="deep">
      <div className="titlebar-side">{left}</div>
      <div className="titlebar-title">{title}</div>
      <div className="titlebar-side end">{right}</div>
      <WindowButtons />
    </div>
  );
}
