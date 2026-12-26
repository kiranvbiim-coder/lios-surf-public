// Shared by the real-model scenarios: gives the throwaway-HOME app a real model endpoint WITHOUT the key ever being on a command line.
// The harness reads LIOS_MODEL_URL / LIOS_MODEL_ID / LIOS_MODEL_KEY (or LIOS_MODEL_KEY_FILE, or LIOS_MODEL_LOCAL=ollama) from its own
// environment and types them into the Settings form like a person would; the app keeps the key in memory only (launch.sh sets
// LIOS_DEV_SECRET_STORE=memory), so no Keychain entry and no file holds it. Nothing here prints the key.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execSync } from "node:child_process";

export function endpointFromEnv(env = process.env) {
  let url = env.LIOS_MODEL_URL || "", id = env.LIOS_MODEL_ID || "", key = env.LIOS_MODEL_KEY || "";
  if (!key && env.LIOS_MODEL_KEY_FILE) key = readFileSync(env.LIOS_MODEL_KEY_FILE, "utf8").trim();
  if (env.LIOS_MODEL_LOCAL === "ollama") { url = url || "http://127.0.0.1:11434/v1"; id = id || "qwen2.5:7b-instruct"; }
  if (!url || !id) return null;
  if (!key && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])/.test(url)) return null; // a remote endpoint needs a key
  return { url, id, key };
}

export function freeGb() {
  const df = execSync("df -k /System/Volumes/Data 2>/dev/null || df -k /", { encoding: "utf8" }).trim().split("\n").pop().split(/\s+/);
  return Number(df[3]) / 1e6;
}

/** Types the endpoint into the window's own form (Settings > AI and model > Use my own endpoint and key) and saves it. Call before the first chat. */
export async function configureEndpoint(w, ep) {
  await w.started();
  await w.waitText("My workspace", 15000); await w.click("New chat"); await w.sleep(800);
  await w.type("Message", "/setup"); await w.click("Send");
  await w.waitText("Use my own endpoint and key", 15000);
  await w.click("Use my own endpoint and key"); await w.waitText("Endpoint URL", 10000);
  await w.type("https://api.example.com/v1", ep.url);
  await w.type("model name as the provider spells it", ep.id);
  if (ep.key) await passwordField(w, ep.key);
  await w.click("Save and start"); await w.sleep(2500);
}
async function passwordField(w, key) {
  await w.debugEval(`const el=[...document.querySelectorAll('input[type=password]')].find(e=>e.offsetParent!==null);if(!el)throw new Error('no key field');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(key)});el.dispatchEvent(new Event('input',{bubbles:true}));return true`);
}

/** Removes anything secret-looking and personal paths from text that will be saved. `extra` = literal strings (the key, the throwaway HOME). */
export function redact(text, extra = []) {
  let t = String(text);
  for (const s of extra.filter((x) => x && x.length >= 6)) t = t.split(s).join("[removed]");
  return t.replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "[key removed]").replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi, "$1 [removed]")
    .replace(/\b(api[_-]?key|token|secret)(["']?\s*[:=]\s*["']?)[A-Za-z0-9._~+\/=-]{8,}/gi, "$1$2[removed]")
    .replace(/\/Users\/[^\/\s"']+/g, "/Users/[person]").replace(/\/var\/folders\/[^\s"']+/g, "[temp folder]");
}
export function saveText(path, text, extra) { writeFileSync(path, redact(text, extra)); }
export { mkdirSync };

/** Waits until the AI has finished answering: no Stop button, and the conversation text unchanged for ~6 s. Returns the chat text. */
export async function waitAnswer(w, ms = 240000) {
  const t0 = Date.now(); let last = null, same = 0;
  for (;;) {
    const stop = await w.debugEval(`return [...document.querySelectorAll('button')].some(b=>b.offsetParent!==null&&/^\\s*Stop\\b/.test((b.getAttribute('aria-label')||'')+' '+b.innerText))`);
    const t = await w.chatText();
    if (!stop && t.trim() && t === last) { if (++same >= 6) return t; } else same = 0;
    last = t;
    if (Date.now() - t0 > ms) throw new Error("the AI did not finish within " + Math.round(ms / 1000) + " s; the conversation shows:\n" + t.slice(0, 500));
    await w.sleep(1000);
  }
}
export const hasSourceLine = (t) => /\bsources?\b/i.test(t) && /\b(20\d\d|as of|today)\b/i.test(t);
