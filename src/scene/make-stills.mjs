// The still pictures of the states, drawn by the scene in the system's WebKit: `bun src/scene/make-stills.mjs` (macOS, Bun 1.4 or newer, ffmpeg).
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os";
const here = import.meta.dir, tmp = mkdtempSync(`${tmpdir()}/stills-`), W = 1680, H = 1050;
await Bun.write(`${tmp}/in.ts`, `import{painter}from"${here}/gl";import{Mover}from"${here}/pose";Object.assign(window,{painter,Mover});`);
await Bun.build({ entrypoints: [`${tmp}/in.ts`], outdir: tmp });
await Bun.write(`${tmp}/page.html`, `<!doctype html><body style="margin:0;background:#000"><script src="in.js"></script>`);
const view = new Bun.WebView({ width: W, height: H });
await view.navigate(`file://${tmp}/page.html`);
for (const state of ["rest", "write", "work", "ask", "done", "fault", "paused"]) {
  await view.evaluate(`(async () => { const c = document.createElement("canvas"); c.width = ${W}; c.height = ${H}; c.style.cssText = "position:absolute;inset:0;width:100%;height:100%"; document.body.replaceChildren(c); const p = painter(c), v = { w: ${W}, h: ${H}, cover: null }; while (!p.ready()) await new Promise((r) => setTimeout(r, 10)); p.draw(new Mover("${state}", v).pose, 3, v); await new Promise((r) => setTimeout(r, 150)); })()`);
  await Bun.write(`${tmp}/${state}.png`, await view.screenshot());
  await Bun.$`ffmpeg -v error -y -i ${tmp}/${state}.png -vf scale=1440:-1:flags=area -q:v 4 -pix_fmt yuvj420p ${here}/stills/${state}.jpg`;
}
view.close();
