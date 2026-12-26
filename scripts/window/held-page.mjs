// The page of a checkout as one folder with made-up data, and its time in our hands: for films and pictures that no change of a file and no busy computer disturbs (macOS, Bun 1.4).
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A window without a screen never has the keyboard: it is told that it has it, and the pictures of the scene are counted. */
export const AWAKE = `document.hasFocus = () => true; window.__pictures = 0; { const own = WebGL2RenderingContext.prototype.drawElements; WebGL2RenderingContext.prototype.drawElements = function (...a) { window.__pictures++; return own.apply(this, a); }; } window.__errs = []; for (const k of ["error", "unhandledrejection"]) addEventListener(k, (e) => __errs.push(String(e.message ?? e.reason)));`;
/** Stops the page's time after __hold(); then each __next(ms) is one picture later. Timers, pictures, animations and the clock all follow it. */
export const HOLD = `{ const raf = requestAnimationFrame.bind(window), caf = cancelAnimationFrame.bind(window), st = setTimeout.bind(window), ct = clearTimeout.bind(window), si = setInterval.bind(window), ci = clearInterval.bind(window), pn = performance.now.bind(performance), dn = Date.now;
  let held = false, now = 0, off = 0, id = 1e7; const q = new Map(), t = new Map(), seen = new WeakSet();
  window.requestAnimationFrame = (f) => { const n = ++id; if (held) q.set(n, f); else { const r = raf((x) => { q.delete(n); f(x); }); q.set(n, { r }); } return n; };
  window.cancelAnimationFrame = (n) => { const x = q.get(n); if (x?.r) caf(x.r); q.delete(n); };
  const later = (f, ms, args, every) => { const n = ++id, run = () => typeof f === "function" ? f(...args) : (0, eval)(f); ms = Math.max(0, +ms || 0); const e = { run, at: performance.now() + ms, every: every ? Math.max(ms, 4) : 0 }; t.set(n, e); if (!held) arm(n, e); return n; };
  const arm = (n, e) => { e.real = st(() => { if (held || !t.has(n)) return; if (e.every) { e.at += e.every; arm(n, e); } else t.delete(n); e.run(); }, Math.max(0, e.at - performance.now())); };
  window.setTimeout = (f, ms, ...a) => later(f, ms, a, false); window.setInterval = (f, ms, ...a) => later(f, ms, a, true);
  window.clearTimeout = window.clearInterval = (n) => { const e = t.get(n); if (e) { ct(e.real); t.delete(n); } };
  performance.now = () => held ? now : pn(); const D0 = dn() - pn(); Date.now = () => Math.round(held ? D0 + now : dn());
  const anims = (dt) => { for (const a of document.getAnimations()) { if (!seen.has(a)) { seen.add(a); a.pause(); if (dt) a.currentTime = 0; continue; } if (a.playState !== "paused") { a.pause(); } const end = a.effect.getComputedTiming().endTime, n = (a.currentTime || 0) + dt * (a.__rate || 1); if (n >= end) a.finish(); else a.currentTime = n; } };
  const upr = Animation.prototype.updatePlaybackRate; Animation.prototype.updatePlaybackRate = function (r) { if (held) this.__rate = r; else upr.call(this, r); };
  window.__hold = () => { now = pn(); held = true; for (const [n, x] of [...q]) if (x?.r) { caf(x.r); q.delete(n); } anims(0); };
  window.__next = async (ms = 1000 / 60) => { now += ms; for (const [n, e] of [...t].sort((a, b) => a[1].at - b[1].at)) if (e.at <= now && t.has(n)) { if (e.every) e.at += e.every; else t.delete(n); e.run(); await 0; } await new Promise((r) => raf(r)); const r = [...q]; for (const [n] of r) q.delete(n); for (const [, f] of r) typeof f === "function" && f(now); anims(ms); await new Promise((r) => raf(() => raf(r))); return 1; };
  window.__realRaf = raf; window.__realNow = pn; window.__realWait = (ms) => new Promise((r) => st(r, ms)); }`;

/** Builds the checkout `root` into `out`, as shipped, with its made-up data. Only the installed vite of that checkout is used; nothing is written into it. */
export async function build(root, out) {
  process.env.NODE_ENV = "production";
  const { build } = await import(`${root}/node_modules/vite/dist/node/index.js`), config = (await import(`${root}/vite.config.ts`)).default;
  await build({ ...config, configFile: false, root, cacheDir: `${out}-cache`, base: "./", define: { ...config.define, "import.meta.env.DEV": "true" }, build: { target: "es2022", outDir: out, emptyOutDir: true, chunkSizeWarningLimit: 9999 }, logLevel: "error" });
}
/** The built page, with `before` run before its own scripts. */
export async function serve(dir, before) {
  const page = await Bun.file(`${dir}/index.html`).text();
  return Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(r) {
    const p = new URL(r.url).pathname; if (p === "/") return new Response(page.replace("<head>", () => `<head><script>${before}</script>`), { headers: { "content-type": "text/html" } });
    const f = Bun.file(dir + p); return (await f.exists()) ? new Response(f) : new Response("", { status: 404 }); } });
}
