// A Python snippet the person types (`$ x = 5`) runs in the chat's own Python, the one the AI's steps use too: what one line makes is there in the next.
// The engine does this in its own terminal (`AgentSession.executePython`) and has no order for it over the wire, only `bash`; so the window's snippet
// comes as one fixed bash text (extrasLogic.ts `shellLine`), and this takes that text, whole, there. Only a command the person typed goes through
// `executeBash` of the chat; the AI's bash step does not. Any other text, and any engine but the pinned one, runs as before: `python3` with a memory of
// one line. Which chat it belongs to, `$$`, the record in the chat and its end are the engine's own.
const SNIPPET = /^python3 - <<'LIOS_PY'\n([\s\S]*)\nLIOS_PY$/;
const VERSION = "19.8.2";
const DONE = Symbol.for("lios.python-session");
export default function pythonSession(pi) {
  let chat;
  try { chat = pi.pi.VERSION === VERSION ? pi.pi.AgentSession.prototype : undefined; } catch { /* another engine */ }
  // Loaded again for a helper or after a reload: the class is one for the whole program.
  if (!chat || chat[DONE] || ["executeBash", "abortBash", "executePython", "abortEval"].some((name) => typeof chat[name] !== "function")) return;
  chat[DONE] = true;
  const { executeBash, abortBash } = chat;
  /** Snippets the person started that still run, by chat: a Stop for commands stops these, and is no Stop for a Python step of the AI. */
  const running = new WeakMap();
  chat.executeBash = async function (command, onChunk, options) {
    const code = typeof command === "string" ? SNIPPET.exec(command)?.[1] : undefined;
    if (code === undefined) return executeBash.call(this, command, onChunk, options);
    running.set(this, (running.get(this) ?? 0) + 1);
    try {
      // From here on it may have begun: what goes wrong is said, never tried a second time through bash.
      const { output, exitCode, cancelled, truncated, totalLines, totalBytes, outputLines, outputBytes, artifactId } =
        await this.executePython(code, onChunk, { excludeFromContext: options?.excludeFromContext === true });
      return { output, exitCode, cancelled, truncated, totalLines, totalBytes, outputLines, outputBytes, ...(artifactId ? { artifactId } : {}) };
    } finally {
      running.set(this, running.get(this) - 1);
    }
  };
  chat.abortBash = function () {
    abortBash.call(this);
    if (running.get(this)) this.abortEval();
  };
}
