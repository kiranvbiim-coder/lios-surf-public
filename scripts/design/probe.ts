// Do the rules bite? Each forbidden thing is put into a file of its own, checked, and taken away again. `npm run lint:probe` (bun); ends with 1 when one gets through.
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const PROBES: [what: string, file: string, code: string, rule: string][] = [
  ["a colour of its own", "css", ".probe { color: #ff00ff; }", "color-no-hex"],
  ["a colour as numbers", "css", ".probe { outline-color: rgba(1, 2, 3, .5); }", "function-disallowed-list"],
  ["a size of its own", "css", ".probe { font-size: 17px; border-radius: 7px; z-index: 999; }", "declaration-strict-value"],
  ["everything moves", "css", ".probe { transition: all 1s; }", "declaration-property-value-disallowed-list"],
  ["layout moves", "css", ".probe { transition: height 1s; }", "no-low-performance-animation-properties"],
  ["paint moves", "css", ".probe { transition: background-color 1s; }", "declaration-property-value-disallowed-list"],
  ["a moving layout in keyframes", "css", "@keyframes probe { to { width: 9px; } }", "no-low-performance-animation-properties"],
  ["startViewTransition", "tsx", "export const probe = () => document.startViewTransition(() => {});", "no-restricted-properties"],
  ["an inline style", "tsx", "export const Probe = () => <p style={{ color: \"red\" }}>x</p>;", "forbid-dom-props"],
  ["HTML5 dragging", "tsx", "export const Probe = () => <p draggable>x</p>;", "forbid-dom-props"],
  ["a colour in a program", "tsx", "export const probe = \"#ff00ff\";", "colour-in-code"],
  ["a dropped failure", "tsx", "export const probe = () => void fetch(\"x\").catch(() => {});", "silent-failure"],
  ["a dropped second hand", "tsx", "export const probe = () => void fetch(\"x\").then(() => 1, () => {});", "silent-failure"],
  ["another value in place of an answer", "tsx", "export const probe = () => fetch(\"x\").catch(() => null);", "silent-failure"],
  ["a value from a catch", "tsx", "export const probe = () => { try { return JSON.parse(\"\"); } catch { return []; } };", "silent-failure"],
  ["a list of the browser's own", "tsx", "export const Probe = () => <select><option>x</option></select>;", "native-control"],
  ["a tick of the browser's own", "tsx", "export const Probe = () => <input type=\"checkbox\" />;", "native-control"],
  ["an empty catch", "tsx", "export const probe = () => { try { JSON.parse(\"\"); } catch {} };", "silent-failure"],
];
let through = 0;
for (const [what, kind, code, rule] of PROBES) {
  const file = `src/zz-probe.${kind}`;
  writeFileSync(root + file, `${code}\n`);
  try {
    const run = Bun.spawnSync(["bun", "scripts/design/lint.ts", "--only", file], { cwd: root }), said = run.stderr.toString();
    const refused = run.exitCode === 1 && said.includes(rule);
    if (!refused) through++;
    console.log(`${refused ? "refused" : "GOT THROUGH"}  ${what.padEnd(30)} ${said.split("\n").find((l) => l.includes("zz-probe") && !l.startsWith("WRONG"))?.trim() ?? said.trim()}`);
  } finally { rmSync(root + file, { force: true }); }
}
process.exit(through ? 1 : 0);
