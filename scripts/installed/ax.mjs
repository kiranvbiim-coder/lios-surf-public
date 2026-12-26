// Drives the SHIPPING app (no test bridge exists in it) through macOS Accessibility, with a throwaway HOME. Needs Accessibility
// permission for the program running this script (macOS asks once). Reads what the person could read; types real keystrokes.
// The reading, pressing and typing are done by a small compiled Swift program (axtool.swift, AXUIElement calls directly): the earlier JXA route made one Apple Event per attribute and
// a read of the LiOS-Surf window took 30-60 s. The program is built on first use into a temp folder (cached by the hash of its source) and the answers are the same as the JXA ones.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** A step's wall-clock budget. Every read below checks it first and caps its own time limit to what is left, so no single read (or its retries) can run past it. */
export class StepTimeout extends Error {}
export class AppGone extends Error {}
let deadline = null, deadlineLabel = "";
export function setDeadline(at, label = "") { deadline = at; deadlineLabel = label; }
export function checkDeadline() { if (deadline !== null && Date.now() > deadline) throw new StepTimeout(`the step used up its time budget (${deadlineLabel})`); }
const remaining = () => (deadline === null ? Infinity : deadline - Date.now());
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

let exe = null;
/** The compiled tool: built once per version of axtool.swift, kept in the temp folder. */
function tool() {
  if (exe) return exe;
  const src = fileURLToPath(new URL("./axtool.swift", import.meta.url));
  const dir = join(tmpdir(), `lios-axtool-${createHash("sha1").update(readFileSync(src)).digest("hex").slice(0, 12)}`);
  const path = join(dir, "axtool");
  if (!existsSync(path)) {
    mkdirSync(dir, { recursive: true });
    const part = `${path}.${process.pid}`;
    try { execFileSync("swiftc", ["-O", src, "-o", part], { stdio: ["ignore", "pipe", "pipe"], timeout: 300000 }); }
    catch (e) { throw new Error(`could not build the accessibility tool (swiftc): ${String(e.stderr || e.message).slice(-300)}`); }
    renameSync(part, path);
  }
  return (exe = path);
}

/** One call of the tool. A read is capped at 30 s (and at what the step has left); a timed-out read is repeated twice. Plain-words problems (exit 2) come back as Errors, "GONE" as AppGone. */
function run(pid, cmd, opts = {}, timeout = 30000) {
  if (process.env.AX_TRACE) { try { appendFileSync(process.env.AX_TRACE, `${new Date().toISOString()} ${cmd} ${JSON.stringify(opts).slice(0, 160)}\n`); } catch { /* trace only */ } }
  let slow = 0;
  const presses = /^(click|press|choose|type|keys)/.test(cmd); // done twice it does two things: a second "New chat" replaces the chat just opened
  for (let i = 0; ; i++) {
    checkDeadline();
    try { process.kill(Number(pid), 0); } catch { throw new AppGone(`the app (process ${pid}) is no longer running: it quit or crashed`); }
    try { return execFileSync(tool(), [String(Number(pid)), cmd, JSON.stringify(opts)], { encoding: "utf8", timeout: Math.max(1000, Math.min(timeout, remaining())), maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] }).replace(/\n$/, ""); }
    catch (e) {
      if (e && (e.code === "ETIMEDOUT" || /ETIMEDOUT/.test(String(e.message)))) { if (presses || slow++ >= 2) throw e; continue; }
      const msg = String(e.stderr || e.message).trim();
      if (/^GONE:/.test(msg)) throw new AppGone(msg.replace(/^GONE:\s*/, ""));
      if (e.status === 2) throw new Error(msg);
      if (process.env.AX_TRACE) { try { appendFileSync(process.env.AX_TRACE, `${new Date().toISOString()}   failed (${e.status ?? e.signal}): ${msg.slice(0, 160)}\n`); } catch { /* trace only */ } }
      if (presses || i >= 2) throw e;
      wait(1500);
    }
  }
}

/** Turns the JXA snippets the steps pass to keys() into key operations: se.keyCode(n), se.keystroke("x", { using: [...] }), delay(s); "return" and mustBeFront() are ignored. */
function keyOps(script) {
  const re = /\s*(?:se\.keyCode\((\d+)(?:\s*,\s*\{\s*using:\s*\[([^\]]*)\]\s*\})?\)|se\.keystroke\(("(?:[^"\\]|\\.)*")(?:\s*,\s*\{\s*using:\s*\[([^\]]*)\]\s*\})?\)|delay\(([\d.]+)\)|mustBeFront\(\)|return\s*"";?)\s*;?/y;
  const ops = []; let at = 0;
  while (at < script.length) {
    re.lastIndex = at; const m = re.exec(script);
    if (!m || m[0].length === 0) throw new Error(`keys(): cannot read this key script: ${script.slice(at, at + 60)}`);
    if (m[1] !== undefined) ops.push({ code: Number(m[1]), mods: m[2] ? JSON.parse(`[${m[2]}]`) : [] });
    else if (m[3] !== undefined) ops.push({ stroke: JSON.parse(m[3]), mods: m[4] ? JSON.parse(`[${m[4]}]`) : [] });
    else if (m[5] !== undefined) ops.push({ delay: Number(m[5]) });
    at = re.lastIndex;
  }
  return ops;
}
/** Sends key presses to the app only if it is frontmost (else throws instead of typing into someone else's window). The script is the same small JXA text as before. */
export function keys(pid, script) {
  return run(pid, "keys", { ops: keyOps(script) });
}
export function connect(pid) {
  return {
    /** Seconds since a person last touched the Mac. */
    untouched: () => run(pid, "untouched"),
    /** Every visible line of text, buttons and fields (name | description | value), one per line. */
    dump: () => run(pid, "dump"),
    /** All words on screen as one text (what a person reads). */
    text: () => run(pid, "text"),
    /** o.exact: the whole name must match (not just its start); o.nth: skip that many earlier matches (0 = the first in page order); o.contains: any part of the name; o.ci: ignore upper/lower case; o.role: only elements whose role matches this pattern (e.g. "PopUp"); o.enabled: refuse a switched-off control (throws "switched off") instead of pressing it for nothing; o.mouse: a real mouse click at the control's centre (for a control that opens a system file window: a page allows that only after a real click, not after AXPress); o.key (on "Send"): press Return instead of looking for the button. */
    click: (label, o = {}) => {
      if (label === "Send" && o.key) { keys(pid, `se.keyCode(36); return "";`); return; } // with the "/" menu open, Return sends and the button need not be looked up
      let r = "none";
      for (let i = 0; i < 4 && r !== "clicked"; i++) {
        checkDeadline(); if (i) wait(1200);
        r = run(pid, "click", { label, nth: o.nth || 0, exact: !!o.exact, contains: !!o.contains, ci: !!o.ci, enabled: !!o.enabled, role: o.role || "", mouse: !!o.mouse });
        if (r === "disabled") break;
      }
      if (r === "disabled") throw new Error(`"${label}" is on the screen but switched off (the app says it is busy)`);
      if (r !== "clicked") throw new Error(`nothing to click named "${label}"`);
    },
    /** Presses several controls in ONE read of the page (for a dialog that closes itself within seconds): each label is looked up (ignoring upper/lower case, any part of the name, buttons and choices only) and pressed in the order given. Returns what was pressed, one word per label: "clicked" or "none". */
    pressAll: (labels) => run(pid, "pressall", { labels }),
    /** Answers a question form in ONE page read: presses the radio button or tick box whose name has `label` (any case), checks that it really became selected (its value reads 1 / true), and only then presses Submit. Returns "submitted", "notfound" (no such choice on screen yet), "unselected" (pressed, but it did not take: nothing is submitted) or "nosubmit". A form left empty is a valid answer to the engine, so Submit is never pressed without the choice. */
    choose: (label) => run(pid, "choose", { label }),
    /** Is the control with exactly this name switched on? "true", "false" or "none" (not on screen). */
    enabled: (label) => run(pid, "enabled", { label }),
    /** "windows=<n> frontmost=<true|false>": is the app there, does it have a window, is it in front. */
    state: () => run(pid, "state"),
    /** Puts focus in the field with this name and types real keystrokes. */
    type: (field, value, mode = "") => {
      let r = "none";
      for (let i = 0; i < 5 && r !== "typed"; i++) { checkDeadline(); if (i) wait(1500); r = run(pid, "type", { field, value, replace: mode === "inplace", noclick: mode === "inplace", nomouse: mode === "focus" }); if (r === "empty") { wait(2500); } }
      if (r === "empty") throw new Error(`the field "${field}" took no text (the page was not ready for input)`);
      if (r !== "typed") throw new Error(`no field named "${field}"`);
    },
    waitText: async (needle, ms = 60000) => { const t0 = Date.now(); for (;;) { checkDeadline(); const t = connect(pid).text(); if (t.includes(needle)) return t; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for "${needle}"`); await new Promise((r) => setTimeout(r, 1500)); } },
  };
}
