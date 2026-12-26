// Do the two comparisons with main bite? The page is broken on purpose, one thing at a time, in a copy outside the checkout; each break must turn the parity test (tests/chat) or the
// presses (scripts/window/chat-presses.mjs) red. Run before each merge: `bun scripts/chat-breaks.mjs [words of a break]`. Ends with 1 when a break goes unseen.
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { differ, presses } from "./window/chat-presses.mjs";
import { open, serve } from "./window/webview.mjs";

const BUTTON = '<button className="ghost" onClick={() => { void navigator', COPIED = '{copied ? "Copied" : "Copy"}</button>\n';
/** What is broken, in which file, and what stands there instead. A list after it names the presses that must see it; without one the drawn text must. */
const BREAKS = [
  ["Copy this answer is gone", "Transcript.tsx", [BUTTON, `{false && ${BUTTON}`, COPIED, COPIED.replace("\n", "}\n")]],
  ["Try again is gone", "Transcript.tsx", ["{unfinished && onRetry && ", "{false && unfinished && onRetry && "]],
  ["Ask again is gone", "Transcript.tsx", ["{onAskAgain && <button", "{false && onAskAgain && <button"]],
  ["Cancel of a choice is gone", "Dialogs.tsx", ['<div className="dialog-actions"><button onClick={() => answer({ type: "cancel" })}>Cancel</button></div>', '<div className="dialog-actions" />']],
  ["Copy code is called an addition", "Markdown.tsx", ['<button className="copy"', '<button data-added="" className="copy"']],
  ["the footer stands over the sources", "Transcript.tsx", ["{g.turn.live ? null : <SourceChips sources={answerSources.get(g.turn.id) ?? []} />}{g.turn.live ? null : <AnswerFooter text={g.turn.footer} />}", "{g.turn.live ? null : <AnswerFooter text={g.turn.footer} />}{g.turn.live ? null : <SourceChips sources={answerSources.get(g.turn.id) ?? []} />}"]],
  ["two lines of the chat are swapped", "Transcript.tsx", ["    for (const t of turns) {\n      if (t.tool) { const last = out", "    for (const t of (turns.length > 3 ? [turns[0], turns[2], turns[1], ...turns.slice(3)] : turns)) {\n      if (t.tool) { const last = out"]],
  ["the answers of a card are turned round", "Dialogs.tsx", ["{d.options.map((option) => (", "{[...d.options].reverse().map((option) => ("]],
  ["No is gone from the approval card", "Dialogs.tsx", ["{d.options.map((option) => (", "{d.options.filter((o) => !isNo(o)).map((option) => ("]],
  ["the safe answer has no keyboard", "Dialogs.tsx", ["autoFocus={isNo(option)}", ""]],
  ["the yes has the keyboard", "Dialogs.tsx", ["autoFocus={isNo(option)}", "autoFocus={!isNo(option)}"]],
  ["thinking is closed while it comes", "ThinkingBlock.tsx", ["userOpen ?? live", "userOpen ?? false"]],
  ["thinking stays open", "ThinkingBlock.tsx", ["userOpen ?? live", "userOpen ?? true"]],
  ["a finished command is closed", "expandAll.ts", ['new Set(["bash", ', "new Set(["]],
  ["a failed step is closed", "expandAll.ts", ['tool.state === "failed" || ', ""]],
  ["what is said on hover is gone", "Transcript.tsx", [' title="Sends your message once more, with its pictures"', ""]],
  ["what a command of the person wrote is gone", "Extras.tsx", ['{run.output ? <pre className="shell-out"><Runs text={run.output} /></pre>', "{run.output ? null"]],
  ["Stop of such a command is gone", "Extras.tsx", ['{run.state === "running" && <button className="link"', '{false && <button className="link"']],
  ["the line about shortened text is gone", "StepView.tsx", ['<p className="stepproblem fine">Long text in this step is shortened here.</p>', "null"]],
  ["opened again: a failed step reads as done", "chatState.ts", ['state: h.failed ? "failed" : "done", sources', 'state: "done", sources']],
  ["opened again: the pictures of a step are gone", "chatState.ts", ["view: h.view, images: h.images,", "view: h.view,"]],
  ["opened again: what a turn took is gone", "chatState.ts", ["{ footer: h.footer, took: h.took }", "{}"]],
  ["opened again: no Try again", "chatState.ts", ["{ unfinished: true, ...(h.failed", "{ ...(h.failed"]],
  ["opened again: nothing says that the turn never ended", "chatState.ts", ['opened || h.role !== "ended"', 'h.role !== "ended"']],
  ["Undo of a step is gone", "StepView.tsx", ['{undo.at === "can" && <button', '{false && <button'], ["undo and files"]],
  ["Keep it as it is, hidden", "StepView.tsx", ['<button type="button" onClick={keepIt}>', '<button type="button" hidden onClick={keepIt}>'], ["undo and files"]],
  ["Undo anyway asks nothing of the host", "StepView.tsx", ["onClick={() => runUndo(true)}", ""], ["undo and files"]],
  ["the head of thinking does nothing", "ThinkingBlock.tsx", ["onClick={() => setAsked({ open: !open, turn: all.turn })}", ""], ["thinking"]],
  ["the answers of an approval do nothing", "Dialogs.tsx", ["onClick={() => choose(option)}", ""], ["approval cards"]],
  ["a yes counts at once", "chat/askWords.ts", ["YES_WAIT_MS = 500", "YES_WAIT_MS = 0"], ["approval cards"]],
  ["the mouse opens a step and shuts it again", "StepView.tsx", ["onClickCapture={follow} onClick={(e) => pressed(e.target as Element)}", "onClickCapture={(e) => { if (!follow(e)) pressed(e.target as Element); }}"], ["opening a step"]],
  ["finished thinking lies over the chat", "ThinkingBlock.tsx", ['className="thinkblock"', 'className={live ? "thinkblock" : "thinkblock over"}', 'data-testid="thinking-text"', 'data-testid="thinking-text" style={{ position: "fixed", inset: 0 }}'], ["thinking", "the answer"]],
];

const root = new URL("..", import.meta.url).pathname, copy = mkdtempSync(join(tmpdir(), "lios-chat-breaks-")), wanted = process.argv.slice(2).join(" "), port = Number(process.env.LIOS_WINDOW_PORT ?? 5317);
const main = JSON.parse(readFileSync(join(root, "tests/chat/presses-as-main.json"), "utf8"));
/** The lines of some parts: from their heading to the next one. */
const partsOf = (lines, names) => { let on = true; return lines.filter((l) => (l.startsWith("# ") && (on = names.includes(l.slice(2))), on)); };
const run = (...cmd) => { const r = Bun.spawnSync(cmd, { cwd: copy }); return { ok: r.exitCode === 0, said: r.stdout.toString() + r.stderr.toString() }; };
let server, unseen = 0;
const drawn = () => {
  const built = run("node_modules/.bin/esbuild", "tests/chat/parity.test.ts", "--bundle", "--platform=node", "--format=cjs", "--jsx=automatic", "--alias:@chat=./src", "--outfile=parity.cjs", "--loader:.css=empty", "--loader:.woff2=empty", "--log-level=error");
  if (!built.ok) throw new Error(built.said.slice(0, 400));
  return Number(/^# fail (\d+)/m.exec(run("node", "--test", "--test-reporter=tap", "parity.cjs").said)[1]);
};
const pressed = async (parts) => { server ??= await serve(copy, port); const page = await open(port); try { return differ(partsOf(main, parts), await presses(page, parts), parts).length; } finally { page.close(); } };
try {
  for (const part of ["src", "vendor", "engineering", "index.html", "vite.config.ts", "package.json", "tsconfig.json", "tests/chat", "tests/replay"]) cpSync(join(root, part), join(copy, part), { recursive: true });
  symlinkSync(join(root, "node_modules"), join(copy, "node_modules"));
  const all = [...new Set(BREAKS.flatMap((b) => b[3] ?? []))].filter((p) => !wanted || BREAKS.some((b) => b[0].includes(wanted) && b[3]?.includes(p)));
  const [a, b] = [drawn(), all.length ? await pressed(all) : 0];
  if (a || b) throw new Error(`the unbroken copy is red already (${a} drawn, ${b} pressed): cure that first`);
  for (const [name, file, [...swaps], parts] of BREAKS.filter(([n]) => n.includes(wanted))) {
    const path = join(copy, "src", file), whole = readFileSync(path, "utf8"); let broken = whole;
    for (let i = 0; i < swaps.length; i += 2) { if (!broken.includes(swaps[i])) throw new Error(`"${name}": this no longer stands in ${file}: ${swaps[i].slice(0, 80)}`); broken = broken.replace(swaps[i], () => swaps[i + 1]); }
    writeFileSync(path, broken);
    const red = parts ? await pressed(parts) : drawn(); if (!red) unseen++;
    console.log(`${red ? "seen  " : "UNSEEN"} ${name} (${red} ${parts ? "presses" : "cases"} red)`);
    writeFileSync(path, whole);
  }
} catch (e) { unseen++; console.error(String(e)); } finally { server?.stop(); rmSync(copy, { recursive: true, force: true }); }
process.exit(unseen ? 1 : 0);
