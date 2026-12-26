import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { brand, brandValue } from "./brand";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Markdown, copyTextOf } from "./Markdown";
import { Control, choicesOf } from "./AllSettings";
import { shownText, textToSave } from "./settingEdit";
import { viewProps } from "./steps";
import { brandCommands, brandDefs, brandError, brandEvent } from "./engineText";
import { stepText } from "./planLogic";
import { CURATED, describe, groupOf, label, prettyName } from "./settingGroups";
import type { CommandChoice, SettingDef, Sequenced } from "./ipc";

/** The window-words rule, as strict as the installed-app scan (scripts/installed/j1.mjs FORBIDDEN): the engine's name anywhere in shown text,
 *  inside paths and web addresses too. */
const ENGINE_NAME = /\b(omp|oh[- ]my[- ]pi)\b/i;

const catalog = JSON.parse(readFileSync("engineering/settings-catalog.json", "utf8")).settings as Record<string, SettingDef>;
const commands = JSON.parse(readFileSync("engineering/engine-commands.json", "utf8")) as CommandChoice[];

test("every setting of the catalogue reads clean as the All-settings list shows it: name, heading, description, default, choices, Reset hint", () => {
  assert.ok(Object.keys(catalog).length >= 700);
  const shown = brandDefs(catalog);
  const leaks: string[] = [];
  for (const [k, d] of Object.entries(shown)) {
    const text = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
    const seen: [string, string][] = [
      ["key", k], ["label", label(k)], ["pretty", prettyName(k)], ["heading", groupOf(k)],
      ["description", describe(d)], ["default", brandValue(text(d.default))], ["resetHint", `Default: ${brandValue(text(d.default))}`],
      ...(d.options ?? []).map((o): [string, string] => ["option", brandValue(o)]),
    ];
    for (const [what, s] of seen) if (ENGINE_NAME.test(s ?? "")) leaks.push(`${k} ${what}: ${s}`);
  }
  assert.deepEqual(leaks, []);
  for (const names of Object.values(CURATED)) for (const k of names) assert.ok(k in catalog, `${k} is curated but not in the catalogue`);
});

test("the unfiltered catalogue does name the engine (so the test above can fail)", () => {
  const raw = Object.values(catalog).filter((d) => ENGINE_NAME.test(d.description) || ENGINE_NAME.test(JSON.stringify(d.default)));
  assert.ok(raw.length >= 20, `only ${raw.length} raw settings name the engine`);
  assert.ok(ENGINE_NAME.test(JSON.stringify(catalog["hindsight.retainContext"].default)), "a string default that is just the name");
  assert.ok(ENGINE_NAME.test(String(catalog["stream.serverUrl"].default)), "a default web address with the name in its host");
});

test("every engine command and skill description reads clean in the slash list", () => {
  assert.ok(commands.length >= 2000);
  const list = brandCommands(commands.map((c) => ({ name: c.name, description: c.description, hint: null, aliases: [], source: null })));
  const leaks = list.filter((c) => ENGINE_NAME.test(`${c.description ?? ""} ${c.hint ?? ""}`)).map((c) => `/${c.name}: ${c.description}`);
  assert.deepEqual(leaks, []);
  // Names are typed and sent back to the engine, so they are never rewritten; none of today's carries the name.
  assert.deepEqual(commands.filter((c) => ENGINE_NAME.test(c.name)).map((c) => c.name), []);
});

const at = (kind: string, rest: Record<string, unknown>) => ({ seq: 1, kind, ...rest }) as unknown as Sequenced;
const NAMED = "omp could not reach https://my.omp.sh; see ~/.omp/logs and OMP-native docs, run `omp update`";
/** An event as it is drawn. The words of a task come through as they are, because they go back when it is ticked; what draws them (`stepText`) filters them. */
const drawn = (e: Sequenced): unknown => { const b = brandEvent(e); return b.kind === "plan" ? { ...b, plan: { ...b.plan, steps: b.plan.steps.map((s) => ({ ...s, text: stepText(s) })) } } : b; };
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

test("every text-bearing event is filtered once, at the entry, whichever screen draws it", () => {
  const helper = { id: "h1", name: NAMED, agent: "omp helper", job: NAMED, status: "working", stopReason: NAMED, intent: NAMED, retry: NAMED, model: null, tool: null, steps: [{ text: NAMED, suite: null, failed: false }], elapsedMs: 1, result: NAMED, canStop: true };
  const turn = { question: NAMED, answer: NAMED, status: "complete", error: NAMED };
  const events = [
    at("notice", { message: NAMED }), at("progress", { message: NAMED }), at("commandOutput", { text: NAMED }), at("answerFooter", { text: NAMED }),
    at("note", { tone: "info", source: "x", text: NAMED, detail: NAMED }), at("advice", { notes: [{ text: NAMED, severity: "nit", advisor: NAMED }] }), at("status", { key: "k", text: NAMED }), at("widget", { key: "k", lines: [NAMED, NAMED], placement: "aboveEditor" }),
    at("title", { text: NAMED }), at("openUrl", { url: "https://example.com", instructions: NAMED }), at("subagent", { id: "a", agent: "omp explore", status: "running", description: NAMED }),
    at("helpers", { helpers: [helper] }), at("plan", { plan: { state: "running", steps: [{ text: NAMED, status: "doing", suite: null }], goal: { text: NAMED, status: "active", canPause: true, canResume: false } } }),
    at("sessionChanged", { title: NAMED, refresh: false }),
    at("toolStart", { id: "t", name: "bash", intent: NAMED }),
    at("btw", { record: { id: "r", ...turn, followUps: [turn] } }),
  ];
  const leaks: string[] = [];
  for (const e of events) for (const s of strings(drawn(e))) if (ENGINE_NAME.test(s)) leaks.push(`${e.kind}: ${s}`);
  assert.deepEqual(leaks, []);
  // What is not prose is left alone: ids, tool names, the address a link opens, the text a dialog answers with.
  const start = brandEvent(at("toolStart", { id: "omp_1", name: "omp_tool", intent: null })) as unknown as { id: string; name: string };
  assert.deepEqual([start.id, start.name], ["omp_1", "omp_tool"]);
  assert.equal((brandEvent(at("openUrl", { url: "https://my.omp.sh/x", instructions: null })) as unknown as { url: string }).url, "https://my.omp.sh/x");
  assert.equal((brandEvent(at("assistantDelta", { messageId: null, text: "om" })) as unknown as { text: string }).text, "om");
});

test("a refused call's words pass the same filter", () => {
  assert.equal(brandError("omp refused: see ~/.omp/logs"), "LiOS refused: see ~/.lios/logs");
  const err = brandError(new Error("omp stopped")) as Error;
  assert.equal(err.message, "LiOS stopped");
});

test("the recorded engine event logs read clean after the filter", () => {
  const leaks: string[] = [];
  for (const f of readdirSync("tests/replay").filter((n) => n.endsWith(".ui.jsonl"))) {
    for (const line of readFileSync(`tests/replay/${f}`, "utf8").split("\n").filter(Boolean)) {
      const e = (JSON.parse(line) as { event: Sequenced }).event;
      if (["assistantDelta", "thinkingDelta", "btwDelta", "dialog", "editorText", "promptResult", "toolDraft", "toolUpdate"].includes(e.kind)) continue; // drawn from joined text, answered back, or file content
      for (const s of strings(drawn(e))) if (ENGINE_NAME.test(s)) leaks.push(`${f} ${e.kind}: ${s}`);
    }
  }
  assert.deepEqual(leaks, []);
});

test("the rules, one by one", () => {
  for (const [from, to] of [
    ["Check for omp updates on startup", "Check for LiOS updates on startup"], ["omp's own tools", "LiOS's own tools"], ["OMP-native security scans", "LiOS-native security scans"],
    ["logs go to ~/.omp/logs/", "logs go to ~/.lios/logs/"], ["lsp.* under .omp/, .claude/", "lsp.* under .lios/, .claude/"], ["default https://qa.omp.sh/v1/grievances)", "default the built-in address)"],
    ["rooms at wss://my.omp.sh", "rooms at the built-in address"], ["see oh-my-pi docs", "see LiOS-Surf docs"], ["install via `omp browser-relay install`", "install via `LiOS browser-relay install`"],
    ["import('omp');", "import('omp');"], ['Model "cancel" not found. Run "omp models" to see available models.', 'Model "cancel" not found. Run "LiOS models" to see available models.'], ["try 'omp update' first", "try 'LiOS update' first"], ["run `omp login`", "run `LiOS login`"], ["compile and ompx", "compile and ompx"],
  ]) assert.equal(brand(from), to);
  assert.equal(brandValue("omp"), "LiOS");
  assert.equal(brandValue("my value"), "my value");
});

// ---- Display only: nothing the filter rewrites is sent back to the engine or used to run something. -------------------------------------

test("a text setting whose value is the engine's name: the field shows brand words, the stored value and what is saved are untouched", () => {
  const def = catalog["hindsight.retainContext"];
  assert.equal(def.default, "omp");
  assert.equal(brandDefs(catalog)["hindsight.retainContext"].default, "omp", "the catalogue default is the engine's own value");
  assert.equal(shownText(def.default), "LiOS");
  const field = renderToStaticMarkup(createElement(Control, { k: "hindsight.retainContext", def, value: def.default, onChange: () => {} }));
  assert.match(field, /value="LiOS"/);
  // Leaving the field without typing writes nothing, so "LiOS" is never saved over "omp".
  assert.equal(textToSave(false, "LiOS", "LiOS"), null);
  // Typing and putting it back writes nothing.
  assert.equal(textToSave(true, "LiOS", "LiOS"), null);
  // Typing something else writes exactly what was typed (the engine's word included, if that is what the person typed).
  assert.deepEqual(textToSave(true, "LiOS", "my notes"), { value: "my notes" });
  assert.deepEqual(textToSave(true, "LiOS", "omp"), { value: "omp" });
  assert.deepEqual(textToSave(true, "LiOS", ""), { value: "" });
  // A stored override that names the engine is also only drawn branded; changing nothing writes nothing.
  assert.equal(textToSave(false, shownText("omp --fast"), shownText("omp --fast")), null);
  // A choice list shows brand words but its values stay the engine's.
  const select = renderToStaticMarkup(createElement(Control, { k: "x", def: { type: "enum", default: "omp", description: "", options: ["omp", "plain"] }, value: "omp", onChange: () => {} }));
  assert.match(select, /role="combobox"[^>]*><span>LiOS<\/span>/);
  assert.deepEqual(choicesOf(["omp", "plain"]), [{ id: "omp", label: "LiOS" }, { id: "plain", label: "plain" }]);
  // JSON editors (list, record) show the stored value as it is: what is shown is what is saved. No catalogue default of that kind names the engine.
  assert.deepEqual(Object.entries(catalog).filter(([, d]) => (d.type === "array" || d.type === "record") && ENGINE_NAME.test(JSON.stringify(d.default))).map(([k]) => k), []);
});

test("a link keeps its real address; only the words around it are branded", () => {
  const url = "https://live.omp.sh/s?a=1";
  const out = renderToStaticMarkup(createElement(Markdown, { text: `Open [the omp stream](${url}) or ${url} or <${url}>.`, onLink: () => {} }));
  assert.ok(out.includes(`href="${url}"`), out);
  assert.equal((out.match(/href="/g) ?? []).length, 3, out);
  assert.ok(out.includes(">the LiOS stream</a>"), out);
  assert.ok(out.includes(">the built-in address</a>"), "a bare address is drawn as words and still opens the real one");
  assert.ok(!/>[^<]*\bomp\b[^<]*</i.test(out), `the name is drawn: ${out}`);
});

test("a code block is drawn in brand words and copied exactly as the model wrote it", () => {
  const out = renderToStaticMarkup(createElement(Markdown, { text: "Run:\n\n```sh\nomp stream --url https://live.omp.sh\n```\n\nand `omp update`.", onLink: () => {} }));
  assert.ok(out.includes("LiOS stream --url the built-in address"), out);
  assert.ok(out.includes("<code>LiOS update</code>"), out);
  const node = createElement("code", { "data-raw": "omp stream --url https://live.omp.sh" }, "LiOS stream --url the built-in address");
  assert.equal(copyTextOf(node), "omp stream --url https://live.omp.sh");
  assert.equal(copyTextOf("plain"), "plain");
});

test("a tool call's payload reaches the screens as the engine sent it; the step shows brand words", () => {
  const args = { path: ".omp/plans/a.md", command: "omp stream" }, view = { args, result: { content: [{ type: "text", text: "wrote ~/.omp/logs/x via omp" }], isError: false } };
  const start = brandEvent(at("toolStart", { id: "t", name: "write", intent: "Save omp notes", view })) as unknown as { view: unknown; intent: string };
  assert.deepEqual(start.view, view);
  assert.equal(start.intent, "Save LiOS notes");
  assert.equal((brandEvent(at("toolDraft", { id: "t", name: "bash", args: "omp stream", done: false })) as unknown as { args: string }).args, "omp stream");
  for (const kind of ["toolUpdate", "toolEnd"]) assert.deepEqual((brandEvent(at(kind, { id: "t", name: "bash", isError: false, view })) as unknown as { view: unknown }).view, view);
  assert.equal((brandEvent(at("promptResult", { id: null, status: "error", settled: true, error: NAMED })) as unknown as { error: string }).error, NAMED, "handed back to the host to classify");
  const step = viewProps({ name: "bash", intent: null, view, state: "done" });
  assert.equal((step.args as { command: string }).command, "LiOS stream");
  assert.ok(!ENGINE_NAME.test(JSON.stringify(step)), JSON.stringify(step));
});

test("no source line sends or copies a value that it has just branded", () => {
  const SINK = /\b(?:invoke|engineCommand|sendPrompt|queueMessage|answerDialog|changeSetting|goalOp|renameSession|writeText|panelCall)\(/;
  const bad: string[] = [];
  for (const f of readdirSync("src").filter((n) => /\.(ts|tsx)$/.test(n) && !/\.test\./.test(n) && !["brand.ts", "engineText.ts", "settingEdit.ts"].includes(n))) {
    readFileSync(`src/${f}`, "utf8").split("\n").forEach((line, i) => { if (/\bbrand(?:Value)?\(/.test(line) && SINK.test(line)) bad.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(bad, []);
});

test("a temp file the engine named after itself reads lios- in the shown path, and nothing else in the path changes", () => {
  const shown = "The screenshot is at /var/folders/rf/h795rj3x0fl5k0y_s3mjd2jw0000gn/T/omp-sshots-3f9a1c.webp (opened above).";
  const out = brand(shown);
  assert.equal(out, "The screenshot is at /var/folders/rf/h795rj3x0fl5k0y_s3mjd2jw0000gn/T/lios-sshots-3f9a1c.webp (opened above).");
  assert.doesNotMatch(out, ENGINE_NAME);
  assert.equal(brand("/tmp/omp-work-1/a.txt"), "/tmp/lios-work-1/a.txt");
  assert.equal(brand("C:\\Users\\a\\AppData\\Local\\Temp\\omp-shots-1.png"), "C:\\Users\\a\\AppData\\Local\\Temp\\lios-shots-1.png");
  assert.equal(brand("/home/a/omp-notes/x.txt"), "/home/a/omp-notes/x.txt", "only temp folders; the person's own names stay");
});

test("the engine's own file names read lios- anywhere they are shown: /export's saved page, screenshots, a name alone; the person's own names stay", () => {
  assert.equal(brand("Session exported to: /Users/quinn/Documents/work/omp-session-2026-12-21T13-02-11.html"), "Session exported to: /Users/quinn/Documents/work/lios-session-2026-12-21T13-02-11.html");
  assert.equal(brand("Saved omp-session-2026-12-21.html in the project"), "Saved lios-session-2026-12-21.html in the project");
  assert.equal(brand("/work/omp-sshots-9.png and /work/omp-frame-sshots-9.png"), "/work/lios-sshots-9.png and /work/lios-frame-sshots-9.png");
  for (const s of ["Session exported to: /w/omp-session-1.html", "omp-session-1.html", "/var/folders/T/omp-sshots-1.webp"]) assert.doesNotMatch(brand(s), ENGINE_NAME);
  assert.equal(brand("/home/a/omp-notes/x.txt"), "/home/a/omp-notes/x.txt");
  assert.equal(brand("an omp-based tool"), "an LiOS-based tool");
});
