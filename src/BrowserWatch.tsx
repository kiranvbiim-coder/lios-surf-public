/** While the AI works in a browser: watch it, take it over, give it back. Taking over is the app's Stop, so nothing the AI had not begun runs while the person
 *  acts; giving back says so to the AI, which looks at the page anew. With its own browser out of sight there is nothing to take: it can be shown from the
 *  next start (the engine's setting `browser.headless`). */
import { useEffect, useState } from "react";
import { quiet, tell } from "./failed";
import { changeSetting, settingOverrides } from "./ipc";

export const GIVEN_BACK = "I did something in the browser myself. Look at the page again before you go on.";

export function BrowserWatch({ chat, running, busy, onTake, onBack }: { /** The chat in front, by its number. */ chat: number; /** A browser step runs now. */ running: boolean; busy: boolean; onTake: () => void; onBack: () => void }) {
  const [seen, setSeen] = useState<boolean | null>(null);
  const [taken, setTaken] = useState<number | null>(null);
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (!running) return;
    let live = true;
    void settingOverrides().then((set) => { if (live) setSeen(set["browser.headless"] === false || set["browser.relay"] === true); }, quiet("then nothing is offered"));
    return () => { live = false; };
  }, [running]);
  if (taken === chat && !running) return (
    <div className="banner" role="status" data-testid="browser-taken">The browser is yours. Do your part, then <button type="button" className="link" disabled={busy} onClick={() => { setTaken(null); onBack(); }}>Give back</button>{" "}
      <button type="button" className="link" onClick={() => setTaken(null)}>Dismiss</button></div>
  );
  if (!running || seen === null) return null;
  return (
    <div className="banner" role="status" data-testid="browser-watch">
      {seen ? <>The AI is using the browser. <button type="button" className="link" onClick={() => { setTaken(chat); onTake(); }}>Take over</button></>
        : asked ? "From the next start of the chat you see the AI's browser."
        : <>The AI is using its browser out of sight. <button type="button" className="link" onClick={() => void changeSetting("browser.headless", false).then(() => setAsked(true), tell("That could not be changed."))}>Show it from now on</button></>}
    </div>
  );
}
