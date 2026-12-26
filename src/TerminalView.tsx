import { quiet } from "./failed";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { maskName } from "./mask";
import { terminalClose, terminalOpen, terminalResize, terminalWrite } from "./ipc";

/** The engine's own terminal screen, exactly as it draws it: status line, / commands, settings, running explanations. */
export function TerminalView({ projectId, resume, start, onRestart }: { projectId: string; resume: string | null; start?: string; onRestart: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const [ended, setEnded] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const look = getComputedStyle(document.documentElement), colour = (token: string) => look.getPropertyValue(token).trim();
    const term = new Terminal({
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace', fontSize: 13, cursorBlink: true, scrollback: 10000,
      allowProposedApi: true, macOptionIsMeta: true,
      theme: { background: colour("--bg-canvas"), foreground: colour("--text-primary"), cursor: colour("--light"), selectionBackground: colour("--border-strong") },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(element);
    fit.fit();
    let alive = true;
    let settled: ReturnType<typeof setTimeout> | undefined;
    let sent = !start;
    let carry: Uint8Array = new Uint8Array(0);
    let flush: ReturnType<typeof setTimeout> | undefined;
    void terminalOpen(projectId, resume, term.cols, term.rows, (chunk) => {
      if (!alive) return;
      if (chunk.exited) { setEnded(true); return; }
      const { out, held: rest } = maskName(carry.length ? Uint8Array.from([...carry, ...chunk.data]) : new Uint8Array(chunk.data), false);
      carry = rest; term.write(out);
      clearTimeout(flush);
      if (carry.length) flush = setTimeout(() => { const f = maskName(carry, true); carry = new Uint8Array(0); term.write(f.out); }, 40);
      // A command that opened this view is typed once the screen has finished drawing (1.5 s without output).
      if (!sent) { clearTimeout(settled); settled = setTimeout(() => { sent = true; void terminalWrite(`${start}\r`).catch(quiet("the terminal shows itself when it has ended")); }, 1500); }
    }).catch((e) => setProblem(String(e)));
    const typed = term.onData((d) => { void terminalWrite(d).catch(quiet("the terminal shows itself when it has ended")); });
    const observer = new ResizeObserver(() => {
      try { fit.fit(); void terminalResize(term.cols, term.rows).catch(quiet("the size is set again at the next change")); } catch { /* hidden while collapsing */ }
    });
    observer.observe(element);
    term.focus();
    return () => {
      alive = false;
      clearTimeout(settled);
      clearTimeout(flush);
      observer.disconnect();
      typed.dispose();
      term.dispose();
      void terminalClose();
    };
  }, [projectId, resume, start]);

  return (
    <div className="terminal-wrap" data-testid="terminal">
      <div className="terminal-host" ref={host} />
      {problem && <div className="terminal-bar notice" role="alert">{problem} <button onClick={onRestart}>Try again</button></div>}
      {ended && <div className="terminal-bar" role="status">The terminal ended. <button onClick={onRestart}>Start it again</button></div>}
    </div>
  );
}
