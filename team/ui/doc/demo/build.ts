// bun ui/doc/demo/build.ts: writes the pages with made-up data to .tmp/demo: index.html (document), team.html (messages, tasks,
// people, start). Open them from any local web server.
const at = new URL(".", import.meta.url).pathname;
for (const [page, name] of [[`${at}index.html`, "index"], [`${at}../../demo/index.html`, "team"]] as const) {
  const r = await Bun.build({ entrypoints: [page], outdir: `${at}../../../.tmp/demo`, naming: { entry: `${name}.[ext]` }, target: "browser", minify: process.argv.includes("--min"), define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "sha256", setup(b) { b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: `${at}crypto.ts` })); } }] });
  console.log(r.outputs.map((o) => `${o.path.split("/").pop()} ${(o.size / 1000).toFixed(0)} KB`).join("\n"));
}
export {};
