import { Component, type ReactNode, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "@fontsource-variable/inter/opsz.css";
import "@fontsource-variable/jetbrains-mono";
import "./tokens.css";
import "./base/reset.css";
import "./base/scrollbars.css";
import "./styles.css";
import "./chat.css";
import "./shell/shell.css";
import "./hud/dock.css";
import "./chat/talk.css";
import "./chat/composer.css";
import "./chat/helpers.css";
import "./base/type.css";
import "./base/print.css";
import "./newlook/newlook.css";
import "./newlook/style.css";
import "./newlook/panels.css";
import "./newlook/chatlook.css";
import "./newlook/officelook.css";
import "./newlook/surflook.css";
import "./newlook/dialogs.css";
import { Opening } from "./newlook/Opening";
import { lean } from "./newlook/lean";
import { newLook } from "./newlook/look";
import { orElse } from "./failed";
import { saveBattery, startLook } from "./theme";
import { initDevKey } from "./devView";
import { aboutInfo, getDeveloperAccess, savesBattery, setDeveloperMode } from "./ipc";
startLook();

/** A fault in the view must never leave a blank window: say what happened and offer a reload. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div style={{ padding: 24, font: "14px system-ui" }} role="alert">
        <h2>Something went wrong in the window</h2>
        <p>Your files and conversations are safe. Reload to continue.</p>
        <pre style={{ whiteSpace: "pre-wrap", fontSize: 12 }}>{`${this.state.error.name}: ${this.state.error.message}\n\n${this.state.error.stack ?? ""}`}</pre>
        <button onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
}

// Development only: `?mock` swaps the Tauri backend for src/fixtures/mock.ts so the interface can be tested in a browser.
if (import.meta.env.DEV && location.search.includes("mock")) {
  await import("./fixtures/mock");
  document.documentElement.dataset.mock = ""; // a browser tab has no window buttons to clear
}
if (newLook()) lean();

await initDevKey(aboutInfo, getDeveloperAccess, setDeveloperMode);

/** While the computer saves its battery nothing travels. Asked at the start, when the window is looked at again, and once a minute while it is seen. */
const askBattery = () => { if (!document.hidden) void savesBattery().catch(orElse(false, "the movement stays as it was chosen")).then(saveBattery); };
askBattery(); addEventListener("focus", askBattery); setInterval(askBattery, 60_000);

// Development only: `?kit` shows the parts every screen is built from (src/kit); `?scene` the place it stands in, in every state (src/scene).
const Gallery = import.meta.env.DEV && location.search.includes("kit") ? (await import("./kit/Gallery")).Gallery : import.meta.env.DEV && new URLSearchParams(location.search).has("scene") ? (await import("./scene/Practice")).Practice : null;

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Boundary>
      {Gallery ? <Gallery /> : <><App /><Opening /></>}
    </Boundary>
  </StrictMode>,
);
