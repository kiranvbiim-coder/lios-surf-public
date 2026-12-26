import { quiet } from "./failed";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
import { ux } from "./uxText";
import { type PanelInfo, appHand, appLink, listPanels, panelCall } from "./ipc";
import { BAD_PAGE_REQUEST, type PanelReply, failureFor, parseFromPage, replyFor, themeFrom } from "./panelLogic";

/**
 * One Suite's page, in a frame that cannot reach the app: `sandbox="allow-scripts"` without `allow-same-origin` gives it no access to
 * this window's page or storage, and the host's policy on the page itself (see panels.rs) gives it no network. It talks to us with
 * messages only, and every request goes to the host's one door, which applies the same rules, cards and trail as for the AI.
 */
export function PanelFrame({ panel }: { panel: PanelInfo }) {
  return panel.app ? <AppFrame panel={panel} /> : <PageFrame panel={panel} />;
}

/**
 * An app's own page (a Suite used as it is): it keeps things under its own address, which is not this window's, and asks for nothing but
 * what a frame cannot do itself - save a file, show or print one, open an address (the person says yes to that one).
 */
function AppFrame({ panel }: { panel: PanelInfo }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const gone = window.setTimeout(() => setSaid(""), 8000);
    return () => window.clearTimeout(gone);
  }, [said]);
  useEffect(() => {
    const on = (event: MessageEvent) => {
      const asked = event.data;
      if (!frame.current || event.source !== frame.current.contentWindow || asked?.lios !== "app") return;
      const failed = (e: unknown) => setSaid(String(e));
      if (asked.kind === "say") { if (typeof asked.text === "string") setSaid(asked.text.slice(0, 300)); return; }
      if (asked.kind === "link") { if (typeof asked.url === "string") void appLink(asked.url).catch(failed); return; }
      const body = asked.file instanceof Blob ? asked.file : typeof asked.html === "string" ? new Blob([asked.html]) : null;
      if (!body || typeof asked.kind !== "string") return;
      setSaid("");
      body.arrayBuffer().then((bytes: ArrayBuffer) => appHand(asked.kind, typeof asked.name === "string" ? asked.name : "", panel.title, new Uint8Array(bytes))).then(setSaid, failed);
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [panel.title]);
  return (
    <>
      {said && <button type="button" className="app-said" role="status" onClick={() => setSaid("")}>{said}</button>}
      <iframe ref={frame} className="panel-frame" title={panel.title} src={panel.url} sandbox="allow-scripts allow-same-origin allow-forms allow-modals" referrerPolicy="no-referrer" data-testid="suite-app" />
    </>
  );
}

function PageFrame({ panel }: { panel: PanelInfo }) {
  const frame = useRef<HTMLIFrameElement>(null);

  const post = useCallback((message: unknown) => frame.current?.contentWindow?.postMessage(message, "*"), []);
  const sendTheme = useCallback(() => {
    const style = getComputedStyle(document.documentElement);
    post({ lios: 1, type: "theme", theme: themeFrom((v) => style.getPropertyValue(v)) });
  }, [post]);
  const sendSize = useCallback(() => {
    const box = frame.current?.getBoundingClientRect();
    if (box) post({ lios: 1, type: "size", width: Math.round(box.width), height: Math.round(box.height) });
  }, [post]);

  useEffect(() => {
    const on = (event: MessageEvent) => {
      // Only the frame this component made, and only messages in the shape the host expects.
      if (!frame.current || event.source !== frame.current.contentWindow) return;
      const asked = parseFromPage(event.data);
      const id = typeof event.data?.id === "number" ? (event.data.id as number) : 0;
      // A request that cannot be understood is answered in words; other chatter from the page is ignored.
      if (!asked) { if (id > 0 && event.data?.type === "call") post(failureFor(id, BAD_PAGE_REQUEST)); return; }
      if (asked.type === "hello") { sendTheme(); sendSize(); return; }
      if (asked.type === "theme") { sendTheme(); post({ lios: 1, type: "reply", id: asked.id, ok: true, text: "" } satisfies PanelReply); return; }
      panelCall(panel.suiteId, panel.screenId, asked.tool, asked.args).then(
        (answer) => post(replyFor(asked.id, answer)),
        () => post(failureFor(asked.id)),
      );
    };
    window.addEventListener("message", on);
    const watch = new MutationObserver(sendTheme);
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-contrast"] });
    const size = new ResizeObserver(sendSize);
    if (frame.current) size.observe(frame.current);
    return () => { window.removeEventListener("message", on); watch.disconnect(); size.disconnect(); };
  }, [panel.suiteId, panel.screenId, post, sendSize, sendTheme]);

  return <iframe ref={frame} className="panel-frame" title={panel.title} src={panel.url} sandbox="allow-scripts" referrerPolicy="no-referrer" data-testid="suite-panel" />;
}

/** The pages the Suites that are on bring. `refresh` changes whenever Suites may have changed; the list is read again then and when the window is used again. */
export function usePanels(refresh: unknown): PanelInfo[] {
  const [panels, setPanels] = useState<PanelInfo[]>([]);
  useEffect(() => {
    let live = true;
    const load = () => void listPanels().then((p) => { if (live) setPanels((old) => (JSON.stringify(old) === JSON.stringify(p) ? old : p)); }, (e) => { quiet("a Suite whose page cannot be listed shows none")(e); if (live) setPanels([]); });
    load();
    window.addEventListener("focus", load);
    window.addEventListener("lios-control-changed", load);
    return () => { live = false; window.removeEventListener("focus", load); window.removeEventListener("lios-control-changed", load); };
  }, [refresh]);
  return panels;
}

/** Opens the right side. It names the pages Suites put there, and says how many files the AI wrote since it was last open. */
export function FilesButton({ written, pages, open = false, onOpen }: { written: string[]; pages: string[]; /** The files are what the right side shows. */ open?: boolean; onOpen: () => void }) {
  return (
    <button type="button" className="bar-files" aria-expanded={open} onClick={onOpen} title={written.length > 0 ? written.slice(-8).join("\n") : `${ux.showFiles} (Cmd/Ctrl+Alt+B)`} data-testid="files-button">
      <Icon name="panelRight" size={16} /><span className="ellipsis">{["Files", ...pages].join(", ")}</span>{written.length > 0 && <span className="files-changed" role="status">{ux.filesChanged(written.length)}</span>}
    </button>
  );
}
