// Drives the real app window through the test bridge (a build made with `node scripts/tauri-build.mjs --bridge`).
// RULE: a scenario may only look at what a person sees (page text, screenshots) and do what a person does (click, type).
// Nothing here reads app state; helpers below are the whole allowed surface.
import { existsSync, readFileSync, statSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";
import net from "node:net";
import { join } from "node:path";

export async function connect(home) {
  // A disk artefact must never look like a product result: refuse to run with little free space.
  const df = execSync("df -k /System/Volumes/Data 2>/dev/null || df -k /", { encoding: "utf8" }).trim().split("\n").pop().split(/\s+/);
  const freeGb = Number(df[3]) / 1e6;
  if (freeGb < 4) throw new Error(`only ${freeGb.toFixed(1)} GB free; the window scenarios need at least 4 GB. Run scripts/clean-disk.sh --go`);
  const bridgeFile = join(home, "Library/Application Support/com.examplecompany.lios-surf/bridge.json");
  for (let i = 0; i < 100 && !existsSync(bridgeFile); i++) await new Promise((r) => setTimeout(r, 200));
  if (!existsSync(bridgeFile)) throw new Error("the app did not open its test bridge within 20 s (is it a bridge build, started with scripts/window/launch.sh?)");
  const info = JSON.parse(readFileSync(bridgeFile, "utf8"));
  const socket = net.connect(info.port, "127.0.0.1");
  await new Promise((res, rej) => { socket.once("connect", res); socket.once("error", rej); });
  let buffer = "", waiting = null;
  socket.on("data", (d) => {
    buffer += d;
    let i;
    while ((i = buffer.indexOf("\n")) >= 0) { const line = buffer.slice(0, i); buffer = buffer.slice(i + 1); waiting?.(JSON.parse(line)); }
  });
  const call = (req) => new Promise((res) => { waiting = res; socket.write(JSON.stringify({ token: info.token, ...req }) + "\n"); });
  const run = async (js, timeoutMs = 30000) => {
    // WebKit's error stacks lack the message, so the message is carried back as a value.
    const wrapped = `try{${js}\n}catch(e){return {__lios_error:String(e&&e.message||e)}}`;
    const r = await call({ op: "eval", js: wrapped, timeoutMs });
    if (!r.ok) throw new Error(String(r.value));
    if (r.value && r.value.__lios_error) throw new Error(r.value.__lios_error);
    return r.value;
  };
  return windowOf(run, call, () => socket.end());
}

/** What a scenario may see and do, over whatever runs a script in the page and brings back its answer (`run`). */
export function windowOf(run, call, close) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  /** The first thing of this kind a person can see and press: nothing hidden, nothing under something else. */
  const SEEN = (at) => `[...document.querySelectorAll(${JSON.stringify(at)})].find(e=>e.getClientRects().length>0&&!e.disabled&&!e.closest('[inert]'))`;
  const there = (at) => run(`return !!${SEEN(at)}`);
  const waitThere = async (at, what, ms = 10000) => { for (const t0 = Date.now(); !(await there(at)); await sleep(200)) if (Date.now() - t0 > ms) throw new Error(`${what} is not on the screen; the window shows:\n${(await api.text()).slice(0, 600)}`); };
  const press = async (at, what) => { await waitThere(at, what); await run(`${SEEN(at)}.click();return 1`); await sleep(500); };
  const STEPS = (title) => `[...document.querySelectorAll('[data-testid=step] .tv-head')].filter(h=>h.innerText.replace(/\\s+/g,' ').includes(${JSON.stringify(title)}))`;
  const CARD = ".dialog.approval.card", PROFILE = "[data-testid=profile]", LIST = "[data-testid=list-button]";
  const typeOnce = (field, text) => run(`const f=${JSON.stringify(field)};const el=[...document.querySelectorAll('input,textarea')].find(e=>e.offsetParent!==null&&!e.disabled&&((e.placeholder||'').includes(f)||(e.getAttribute('aria-label')||'').includes(f)));if(!el)throw new Error('no usable field '+f+'; fields seen: '+[...document.querySelectorAll('input,textarea')].map(e=>(e.placeholder||e.type)+(e.disabled?'(disabled)':'')).join(' | '));const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(text)});el.dispatchEvent(new Event('input',{bubbles:true}));el.focus();return true`);
  const api = {
    ping: () => call({ op: "ping" }),
    /** Escape hatch for debugging a scenario; scenarios themselves must not read app state. */
    debugEval: run,
    /** What a person reads: the visible text of the window. */
    text: () => run("return document.body.innerText"),
    /** Waits until the visible text contains `needle`. */
    async waitText(needle, ms = 15000) { const t0 = Date.now(); for (;;) { const t = await api.text(); if (t.includes(needle)) return Date.now() - t0; if (Date.now() - t0 > ms) throw new Error(`timed out waiting for "${needle}"; the window shows:\n${t.slice(0, 600)}`); await sleep(250); } },
    /** Clicks the first visible button/link/tab whose label contains `label`. */
    click: (label) => run(`const l=${JSON.stringify(label)};const els=[...document.querySelectorAll('button,a,[role=button],[role=tab],summary,label')].filter(e=>e.offsetParent!==null&&!e.closest('[inert]')&&[e.innerText,e.getAttribute('aria-label'),e.title].join(' ').includes(l));if(!els.length)throw new Error('nothing to click labelled '+l);els[0].click();return true`),
    /** Types into the field with this placeholder or label, as a person would. */
    type: async (field, text) => { const t0 = Date.now(); for (;;) { try { return await typeOnce(field, text); } catch (e) { if (Date.now() - t0 > 60000) throw e; await sleep(300); } } },
    /** The window has come up: the profile stands at the foot of the chats, or the button that brings the chats. */
    started: (ms = 30000) => waitThere(`${PROFILE}, ${LIST}`, "the profile at the foot of the chats", ms),
    /** Settings, as a person opens them: the profile at the foot of the chats, then one word of the list. Without a `part` the list itself.
     *  `explained`: the sentences over what is set as well, which stand there once the ⓘ is pressed.
     *  Parts: ai, safety, look, memory, folder, skills, usage, chat, help, all (src/shell/SettingsPanel.tsx). */
    async settings(part, explained = false) {
      if (!(await there(".sp"))) { if (!(await there(PROFILE))) await press(LIST, "the button of the chats"); await press(PROFILE, "the profile"); }
      if (!(await there(".sp-words"))) await press(".sp > header button:first-child", "the way back to all settings");
      if (part) { await press(`.sp-word[data-part=${part}]`, `"${part}" in Settings`); await waitThere(`.sp-body[data-part=${part}]`, `the page "${part}" of Settings`); }
      if (explained && !(await there(".sp [data-testid=explain][aria-pressed=true]"))) await press(".sp [data-testid=explain]", "the button that explains the page");
    },
    /** Puts Settings away, where they are open. */
    closeSettings: async () => { if (await there(".sp")) await press(".sp [aria-label='Close Settings']", "the cross of Settings"); },
    /** What stands behind ••• under the message box, one line each ("Model" with the model of this chat first). */
    async chatMenu() {
      await press("[data-testid=more-button]", "••• under the message box"); await waitThere(".k-menu", "the menu of the chat");
      const lines = await run("return [...document.querySelectorAll('.k-menu [role^=menuitem]')].map(e=>e.innerText.replace(/\\s+/g,' ').trim())");
      await press("[data-testid=more-button]", "••• under the message box");
      return lines;
    },
    /** The question before the AI changes something (Approval in src/Dialogs.tsx), and the person's answer; it is read before it is answered. */
    waitAsked: async (ms = 60000) => { await waitThere(CARD, "the question before a change", ms); await sleep(700); },
    asked: () => there(CARD),
    answer: (yes) => press(`${CARD} button.${yes ? "allow" : "deny"}`, yes ? "the yes" : "the no"),
    /** One of several in a list of the kit: the list by its name, then the line that says `words`. */
    async choose(name, words) {
      await press(`.k-select[aria-label^=${JSON.stringify(`${name}: `)}]`, `the list "${name}"`);
      await run(`const o=[...document.querySelectorAll('.k-option')].find(o=>o.innerText.includes(${JSON.stringify(words)}));if(!o)throw new Error('the list has no line '+${JSON.stringify(words)});o.click();return 1`); await sleep(400);
    },
    /** Waits until a step whose line says `title` has ended, saying yes to a question the app asks first, as a person would. */
    async stepEnded(title, ms = 90000) {
      for (const t0 = Date.now(); ; await sleep(400)) {
        if (await api.asked()) { await api.waitAsked(); await api.answer(true); }
        if (await run(`return ${STEPS(title)}.some(h=>h.closest('[data-testid=step]').dataset.state!=='running')`)) return;
        if (Date.now() - t0 > ms) throw new Error(`timed out waiting for the step "${title}":\n${(await api.text()).slice(-600)}`);
      }
    },
    /** Opens the newest step whose line says `title`; one that is open stays so (Look > Show the work keeps them open). */
    openStep: async (title) => { await run(`const h=${STEPS(title)}.at(-1);if(!h)throw new Error('no step "'+${JSON.stringify(title)}+'"');if(h.getAttribute('aria-expanded')!=='true')h.click();return 1`); await sleep(400); },
    /** The same for the newest thought of the AI. */
    openThought: async () => { await run("const h=[...document.querySelectorAll('.thinkhead')].at(-1);if(!h)throw new Error('no thought of the AI is shown');if(h.getAttribute('aria-expanded')!=='true')h.click();return 1"); await sleep(400); },
    press: (key) => run(`const el=document.activeElement;for(const t of ['keydown','keyup'])el.dispatchEvent(new KeyboardEvent(t,{key:${JSON.stringify(key)},bubbles:true}));return true`),
    /** The app window only (macOS needs Screen Recording permission for the program that launched the app; without it the
     *  image is blank or missing). Fails loudly on a missing, tiny or featureless capture. Delete it with discard() unless a test failed. */
    async screenshot(path) {
      // An inactive window is captured blank: bring it to the front first.
      try { execSync(`osascript -e 'tell application "System Events" to set frontmost of first process whose name contains "lios" to true'`, { stdio: "ignore" }); } catch {}
      await sleep(700);
      const r = await call({ op: "screenshot", path });
      let size = 0, w = 0, h = 0;
      try { size = statSync(path).size; const head = readFileSync(path).subarray(16, 24); w = head.readUInt32BE(0); h = head.readUInt32BE(4); } catch {}
      if (!r.ok || size < 120000 || w < 400 || h < 300) throw new Error(`screenshot looks blank or wrong (ok=${r.ok}, ${size} bytes, ${w}x${h}). On macOS give Screen Recording permission to the program that launched the app (System Settings > Privacy & Security > Screen Recording).`);
      return { path, size, w, h };
    },
    discard: (path) => rmSync(path, { force: true }),
    /** The operating system's file chooser cannot be reached from a page, so the answers a person would pick in it are
     *  queued for the next dialogs (honoured only by test builds, see src/dialog.ts). Everything else is done through the page. */
    answerDialogs: (paths) => run(`window.__lios_answers=${JSON.stringify(paths)};return true`),
    /** The words a person reads in the conversation: the AI's answers and steps (not the person's own message, and not the
     *  scripted test model's echo of it). */
    chatText: () => run(`const root=document.querySelector('[data-testid=transcript]');if(!root)return '';const out=[];for(const el of root.querySelectorAll(':scope > :not(.talk-parts), .talk-part > *')){if(el.matches('p.user'))continue;const t=el.innerText||'';if(t.startsWith('Synthetic reply.'))continue;out.push(t)}return out.join('\\n')`),
    /** Everything a person can read or hear in the window: visible text, plus labels, titles, placeholders and alt text. */
    windowText: () => run(`const out=[document.body.innerText];for(const el of document.querySelectorAll('[aria-label],[title],[placeholder],[alt]')){for(const a of ['aria-label','title','placeholder','alt']){const v=el.getAttribute(a);if(v)out.push(v)}}return out.join('\\n')`),
    /** Fails when the whole window shows the engine's name or a secret (not only the answer). */
    assertWindowClean: async () => api.assertClean(await api.windowText(), "the window"),
    /** What a person can read, without their own messages (those are theirs to write). */
    strictWindowText: () => run(`const clone=document.body.cloneNode(true);clone.querySelectorAll('p.user').forEach(e=>e.remove());const out=[clone.innerText];for(const el of clone.querySelectorAll('[aria-label],[title],[placeholder],[alt]')){for(const a of ['aria-label','title','placeholder','alt']){const v=el.getAttribute(a);if(v)out.push(v)}}return out.join('\\n')`),
    /** The whole window (without the person's own messages) against the engine name, secrets and absolute home paths. */
    assertWindowStrict: async () => api.assertClean(await api.strictWindowText(), "the window", true),
    /** Fails when the conversation shows the engine's name or a secret. */
    assertClean: async (given, where = "the conversation", strict = false) => {
      const text = given ?? await api.chatText();
      // Only the engine's name and secrets are banned: tool names, commands, paths (home shown as ~) and JSON are allowed on screen.
      const rules = [[/\b(OMP|oh-my-pi)\b/i, "the engine's name"], [/\bsk-[A-Za-z0-9]{6,}/, "an API key"], [/\bBearer\s+[A-Za-z0-9._~+\/=-]{6,}/, "a bearer token"], [/\b(ghp|gho|ghs)_[A-Za-z0-9]{10,}|\bAKIA[A-Z0-9]{12,}/, "a service token"]];
      if (strict) rules.push([/\/Users\/[A-Za-z0-9._-]+/, "an absolute home folder path (home shows as ~)"]);
      const found = [];
      for (const [re, what] of rules) {
        const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
        const seen = new Set();
        for (const m of text.matchAll(g)) { if (seen.has(m[0])) continue; seen.add(m[0]); found.push(`${what}: "${m[0]}" in "${text.slice(Math.max(0, m.index - 50), m.index + 60).replace(/\n/g, " ")}"`); if (seen.size >= 4) break; }
      }
      if (found.length) throw new Error(`${where} shows the engine's name or a secret (${found.length}):\n  - ${found.join("\n  - ")}`);
      return true;
    },
    sleep,
    close,
  };
  return api;
}
