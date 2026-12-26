import { useEffect, useState } from "react";
import { quiet } from "./failed";
import { settingDefs, settingOverrides } from "./ipc";

/** What the engine's own setting hides from the AI, in words; null while it is not known. */
export const hiddenWords = (setting: unknown): string | null => setting === "off" ? "Nothing is hidden from it now: this was switched off in All settings." : setting === "on" ? "Keys and passwords found on this computer are hidden before your words go to the AI. When a message holds a key or a login, you are asked first." : setting === "auto" ? "When a message holds a key or a login, you are asked before it goes to the AI. A password in plain words is not known by its form." : null;

/** Settings > Safety, what the AI may do, what is hidden from it, how to stop it. What is set stands under it (Settings.tsx, Control). */
export function Safety() {
  const [hides, setHides] = useState<unknown>(null);
  useEffect(() => { void Promise.all([settingDefs(), settingOverrides()]).then(([d, o]) => setHides(o["secrets.enabled"] ?? d["secrets.enabled"]?.default), quiet("the sentence about secrets is left out")); }, []);
  const hidden = hiddenWords(hides);
  return (
    <section data-testid="safety" className={hides === "off" ? undefined : "sp-more"}><h3>Safety</h3>
      <div className="p-three">
        <div data-added=""><h4>What is hidden from it</h4>
          {hidden && <p>{hidden}</p>}<p>Keys you save for Suites and tool servers stay in your computer's password store.</p></div>
        <div data-added=""><h4>How to stop it</h4>
          <p>Stop, or Esc, ends what it does now. The pause holds in every chat until you end it.</p></div>
        <div data-added=""><h4>Where it works</h4>
          <p>In the folder you choose. It is not a locked room: the AI can also open other files on this computer that you can open.</p></div>
      </div>
    </section>
  );
}
