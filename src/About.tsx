import { useEffect, useState } from "react";
import { aboutInfo, readLegalNotices, type AboutInfo } from "./ipc";
import { Button } from "./kit/parts";

export const NOTICES_MISSING = "The legal notices could not be shown. Reinstalling the app brings them back.";

/** The commit this window was built from; a shipping build checks it is there (scripts/tauri-build.mjs). */
const WINDOW_COMMIT: string | undefined = import.meta.env?.VITE_LIOS_COMMIT;

/** The notice text, or one plain sentence: whatever the host says when it cannot read the notices never reaches the screen. */
export async function loadNotices(read: () => Promise<string>): Promise<{ text: string; failed: boolean }> {
  try {
    const text = await read();
    return text.trim() ? { text, failed: false } : { text: NOTICES_MISSING, failed: true };
  } catch { // it says so itself
    return { text: NOTICES_MISSING, failed: true };
  }
}

/** Settings > About: the product, its version, and the legal notices (the one place the upstream credit is shown in full). */
export function About({ onBack }: { onBack?: () => void }) {
  const [info, setInfo] = useState<AboutInfo | null>(null);
  const [unread, setUnread] = useState(false);
  const [notices, setNotices] = useState<{ text: string; failed: boolean } | null>(null);
  useEffect(() => { void aboutInfo().then(setInfo, () => setUnread(true)); }, []);
  const name = info?.name ?? "LiOS-Surf";
  return (
    <section className="about k-stack" data-testid="about">
      <h3>{name}</h3>
      {info && <p className="k-says" data-window-build={WINDOW_COMMIT}>Version {info.version}, build {info.buildNumber}{info.build ? ` (${info.build})` : ""}</p>}
      {unread && <p className="k-says" role="status">The version could not be read.</p>}
      <p className="k-lead">Built on open-source software. See the notices.</p>
      <div className="k-actions">
        {!notices
          ? <Button onClick={() => void loadNotices(readLegalNotices).then(setNotices)}>Legal notices</Button>
          : <Button onClick={() => setNotices(null)}>Hide legal notices</Button>}
        {onBack && <Button quiet icon="arrowLeft" onClick={onBack}>Back to settings</Button>}
      </div>
      {notices ? <pre className="legal-notices" role="region" aria-label="Legal notices text" tabIndex={0} data-testid="legal-notices">{notices.text}</pre> : null}
    </section>
  );
}
