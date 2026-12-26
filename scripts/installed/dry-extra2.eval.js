// Dry run of scripts/installed/full-extra2.mjs (F17 F19 F22 F25 F26) against the MOCK page, by the same stand-in as dry-extra.eval.js (this file reads that one and swaps the module and the call).
//   cd <worktree> && npx vite --port 1435 --host 127.0.0.1 &
//   const f = new (Object.getPrototypeOf(async()=>{}).constructor)("browser","OUT","ONLY", await Bun.file("scripts/installed/dry-extra2.eval.js").text()); globalThis.DRY_PORT = 1435; globalThis.DRY_ROOT = "<worktree>"; await f(browser, "/tmp/drv-dry2", ["F17","F22"]);
// What it proves: the labels the steps click and type exist on the real interface. What it cannot: anything that needs a model, a native menu, a helper, Return/Cmd+Return/Option+Up or macOS accessibility.
const root = globalThis.DRY_ROOT || "/Users/quinn/Desktop/lios-pi-done";
let src = await Bun.file(`${root}/scripts/installed/dry-extra.eval.js`).text();
src = src.replaceAll("scripts/installed/full-extra.mjs", "scripts/installed/full-extra2.mjs")
  .replace("const { makeExtraSteps } = await import(copy);", "const { fullStepsBatch2 } = await import(copy);")
  .replace("const run = makeExtraSteps(ctx);\nawait run();", "await fullStepsBatch2(ctx);");
if (!src.includes("fullStepsBatch2(ctx)")) throw new Error("dry-extra.eval.js changed shape: update dry-extra2.eval.js");
const f = new (Object.getPrototypeOf(async () => {}).constructor)("browser", "OUT", "ONLY", src);
return await f(browser, OUT, ONLY);
