#!/usr/bin/env node
// No failure is swallowed without a word. Outside tests, `let _ = …` and a bare `….ok();` in crates/*/src and src-tauri/src must say why, on the same line
// or the one above: `// ignored: <reason>`. Better is to tell the person, or `unwaited::or_log` / `clear_scratch` (the app's own log).
// Text, not clippy (`let_underscore_must_use`): clippy needs a build of all crates, does not see a bare `.ok();`, and wants an attribute instead of a line.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

/** Files still to be gone through, with how many they hold today. The number may only fall; at 0 the line goes. */
export const STILL_OPEN = {
};

/** Blanks every item under `#[cfg(test)]`, keeping the line numbers. */
export function withoutTests(text) {
  let out = text;
  for (let at; (at = out.search(/#\[cfg\(test\)\]/)) >= 0; ) {
    const rest = out.slice(at);
    const open = rest.search(/[{;]/);
    let end = open + 1;
    if (rest[open] === "{") {
      // It ends at the bracket that stands as far left as its attribute does, with the next item or the end of the file behind it (a script
      // written inside a test may have a bracket there too).
      const indent = out.slice(out.lastIndexOf("\n", at) + 1, at);
      const close = new RegExp(`\\n${indent}}[ \\t]*(?=\\s*$|\\s*\\n\\s*(?:}|#\\[|/{2,3} |(?:pub|fn|mod|impl|struct|enum|use|static|const|type|unsafe)\\b))`).exec(rest.slice(open));
      const line = close ? open + close.index : rest.length;
      const oneLine = rest.slice(open, rest.indexOf("\n", open));
      end = !close || /}\s*$/.test(oneLine) ? open + oneLine.length : line + close[0].length;
    }
    out = out.slice(0, at) + rest.slice(0, end).replace(/[^\n]/g, " ") + rest.slice(end);
  }
  return out;
}

/** The lines (counted from 1) that ignore a result without a reason. */
export function silent(text) {
  const lines = withoutTests(text).split("\n");
  return lines.flatMap((line, n) => {
    if (/^\s*\/\//.test(line)) return [];
    const thrown = /\blet _ = (?!&?\w+;|\(?[&\w, ]+\)?;)/.test(line) || /\blet _ =\s*$/.test(line);
    const dropped = /\.ok\(\);/.test(line) && !statement(lines, n).match(/\blet\b|\breturn\b|[^=!<>]=[^=>]/);
    const reason = /\/\/ ignored[^:]*: \S/;
    return (thrown || dropped) && !reason.test(line) && !reason.test(lines[n - 1] ?? "") ? [n + 1] : [];
  });
}

function statement(lines, n) {
  let from = n;
  while (from > 0 && !/[;{}]\s*(\/\/.*)?$/.test(lines[from - 1]) && lines[from - 1].trim()) from--;
  return lines.slice(from, n + 1).join(" ");
}

function rustFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? rustFiles(path) : name.endsWith(".rs") ? [path] : [];
  });
}

export function run() {
  const folders = [...readdirSync(join(root, "crates")).filter((c) => c !== "lios-testkit").map((c) => join(root, "crates", c, "src")), join(root, "src-tauri/src")];
  const found = [];
  for (const path of folders.flatMap(rustFiles)) {
    const name = relative(root, path).replaceAll("\\", "/");
    if (name.endsWith("/testdouble.rs") || name.endsWith("/tests.rs")) continue; // a stand-in for Company, and `#[cfg(test)] mod tests;`: compiled for tests only
    const lines = silent(readFileSync(path, "utf8"));
    if (name in STILL_OPEN) {
      if (lines.length !== STILL_OPEN[name]) found.push(`${name}: ${lines.length} without a reason, the list says ${STILL_OPEN[name]} (lines ${lines.join(", ")})`);
    } else found.push(...lines.map((n) => `${name}:${n}: a failure here says nothing`));
  }
  return found;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = run();
  for (const line of found) console.log(line);
  console.log(`silent errors: ${found.length}; still to go through: ${Object.values(STILL_OPEN).reduce((a, b) => a + b, 0)} in ${Object.keys(STILL_OPEN).length} files`);
  process.exitCode = found.length ? 1 : 0;
}
