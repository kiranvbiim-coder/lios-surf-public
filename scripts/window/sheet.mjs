// Contact sheets of the pictures a check left: bun scripts/window/sheet.mjs <folder> <begin of the names>. One sheet per width and theme in <folder>/sheets.
import { mkdirSync, readdirSync } from "node:fs";
const [dir, begin = ""] = process.argv.slice(2);
mkdirSync(`${dir}/sheets`, { recursive: true });
const all = readdirSync(dir).filter((f) => f.startsWith(begin) && f.endsWith(".png"));
for (const kind of new Set(all.map((f) => /-(\d+-(?:light|dark))\.png$/.exec(f)?.[1]).filter(Boolean))) {
  const files = all.filter((f) => f.endsWith(`-${kind}.png`)).sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const width = kind.startsWith("1500") ? 700 : 520, columns = kind.startsWith("1500") ? 3 : 4;
  const figures = await Promise.all(files.map(async (f) => `<figure style="margin:0"><img src="data:image/png;base64,${Buffer.from(await Bun.file(`${dir}/${f}`).arrayBuffer()).toString("base64")}" style="width:${width}px;display:block"><figcaption>${f}</figcaption></figure>`));
  const page = `${dir}/sheets/.page.html`;
  await Bun.write(page, `<body style="margin:0;padding:10px;background:#777;color:#fff;font:14px sans-serif;display:grid;gap:10px;grid-template-columns:repeat(${columns},${width}px)">${figures.join("")}</body>`);
  const size = { width: columns * (width + 10) + 10, height: 6000 };
  let view = new Bun.WebView(size);
  await view.navigate(`file://${page}`);
  size.height = await view.evaluate(`Promise.all([...document.images].map((i) => i.decode())).then(() => Math.ceil(Math.max(...[...document.querySelectorAll("figure")].map((f) => f.getBoundingClientRect().bottom))) + 10)`);
  view.close(); view = new Bun.WebView(size);
  await view.navigate(`file://${page}`);
  await view.evaluate(`Promise.all([...document.images].map((i) => i.decode())).then(() => 1)`);
  await new Promise((r) => setTimeout(r, 1000)); // decoded is not yet painted
  await Bun.write(`${dir}/sheets/${kind}.png`, await view.screenshot());
  view.close();
  await Bun.file(page).delete();
}
