import { viewOf } from "./testStep";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { StepBlock } from "./chat/StepBlock";
import { together, webKind, webSources } from "./chat/webSteps";
import { SourceChips, uniqueSources } from "./Sources";
import { StepView, pressLink } from "./StepView";
import { Transcript } from "./Transcript";
import type { Turn } from "./chatState";
import { stepOpen } from "./expandAll";
import { activityOf, headlineOf, mergeView, stepName, viewProps, withToolStart, type ModuleName, type StepTool } from "./steps";
import { mayUndoFile, newestChange, writtenFile } from "./stepFilesLogic";
import { ToolView } from "./vendor/omp-tool-view/collab-web/src/tool-render/ToolView";
import { setShowsAll } from "./expandAll";

// The closed look is what these tests are about; a new window starts with the work shown.
setShowsAll(false);

const step = (t: Partial<StepTool> & { name: string }): StepTool => ({ callId: "c", intent: null, state: "done", ...t });
const closed = (t: StepTool, modules: ModuleName[] = []) => renderToStaticMarkup(<StepView tool={t} modules={modules} undoable={false} projectId="p" />);
/** What a person sees after opening the step. */
const open = (t: StepTool) => { const v = viewProps(t); return renderToStaticMarkup(<ToolView name={stepName(t, [])} args={v.args} result={v.result} running={t.state === "running"} partial={v.partial} intent={v.intent} defaultOpen />); };
const finance: ModuleName[] = [{ id: "finance", name: "LiOS Finance", servers: ["calc"], tools: { yield_curve: { doing: "Working out the curve…" } }, display: { bond_price: { title: "Bond price", headline: [{ field: "cleanPricePct", label: "Price", unit: "% of face value", decimals: 2 }] } } }];

test("a step is open while it runs, when it failed, and when its kind is worth reading done; what the person asked for stands over that", () => {
  for (const name of ["bash", "edit", "write", "ask", "todo"]) for (const state of ["running", "failed", "done"] as const) assert.equal(stepOpen({ name, state }, null, false), true, name);
  for (const name of ["read", "grep", "glob", "find", "lsp", "web_search", "mcp__mine_tool"]) {
    assert.deepEqual((["running", "failed", "done"] as const).map((state) => stepOpen({ name, state }, null, false)), [false, true, false], `${name}, quick`);
    assert.deepEqual((["running", "failed", "done"] as const).map((state) => stepOpen({ name, state }, null, true)), [true, true, false], `${name}, after a second`);
  }
  for (const state of ["running", "failed", "done"] as const) for (const name of ["bash", "read"]) for (const asked of [true, false]) assert.equal(stepOpen({ name, state }, asked, false), asked);
  assert.match(closed(step({ name: "bash", view: viewOf({ command: "ls" }, "a") })), /aria-expanded="true".*tv-body/s);
  assert.match(closed(step({ name: "read", view: viewOf({}, "a", undefined, true), state: "failed" })), /aria-expanded="true"/);
});

test("a link in a result is never followed by the window: a web address goes to the host, anything else goes nowhere", () => {
  const press = (href: string | null) => {
    const seen: string[] = [];
    const target = { closest: () => (href === null ? null : { getAttribute: () => href }) } as unknown as EventTarget;
    const taken = pressLink({ target, preventDefault: () => seen.push("held"), stopPropagation: () => {} }, (url) => seen.push(url));
    return [taken, ...seen];
  };
  assert.deepEqual(press("https://example.com/a?b=1"), [true, "held", "https://example.com/a?b=1"]);
  for (const bad of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,x", "/relative", "lios://x"]) assert.deepEqual(press(bad), [true, "held"], bad);
  assert.deepEqual(press(null), [false]);
});

test("the engine's view never gets a picture to open by itself, wherever the result holds it", () => {
  const picture = { type: "image", data: "aGVsbG8=", mimeType: "image/png" };
  for (const name of ["generate_image", "read", "bash", "browser", "eval", "mine: draw"]) {
    const html = open(step({ name, view: { args: { subject: "a boat" }, result: { content: [{ type: "text", text: "made it" }, picture], details: { images: [picture, { data: "aGVsbG8=", mimeType: "image/png" }], cells: [] }, isError: false } } }));
    assert.doesNotMatch(html, /aGVsbG8|tv-img/, name);
  }
});

test("a step shows the engine's name, summary and details", () => {
  const ran = step({ name: "read", view: viewOf({ path: "~/work" }, "a\nb") });
  assert.match(closed(ran), /aria-expanded="false"/);
  assert.match(closed(ran), /tv-name">read</);
  assert.match(closed(ran), /~\/work/);
  assert.doesNotMatch(closed(ran), /tv-body/);
  assert.match(open(ran), /<pre class="tv-pre[^"]*">a\nb/);
});

test("a change is drawn from the diff in the payload", () => {
  assert.match(open(step({ name: "edit", view: viewOf({ path: "a.txt" }, "ok", "@@ -1 +1 @@\n-two\n+changed") })), /tv-diff-row--add">\+changed/);
});

test("the call and its result arrive apart and are drawn together, live output included", () => {
  const turns = withToolStart([] as { id: number; role: string; text: string; tool?: StepTool & { callId: string } }[], { id: "c", name: "bash", intent: null, view: { args: { command: "make" } } }, 1, 0);
  const tool = turns[0].tool!;
  const during = { ...tool, view: mergeView(tool.view, { result: { content: [{ type: "text", text: "step 1" }], isError: false } }) };
  assert.match(closed(during), /tv-partial">step 1/);
  const after = { ...during, state: "done" as const, view: mergeView(during.view, { result: { content: [{ type: "text", text: "all built" }], isError: false } }) };
  assert.match(open(after), /make/);
  assert.match(open(after), /all built/);
});

test("a long write keeps its path, Open and Undo: the whole call comes in the payload, however the short text field was cut", () => {
  const content = Array.from({ length: 200 }, (_, i) => `row ${i + 1}: ${"x".repeat(45)}`).join("\n");
  assert.ok(content.length > 10_000);
  const args = { path: "reports/q4.csv", content };
  const long = step({ name: "write", view: { args, result: { content: [{ type: "text", text: "Wrote 200 lines" }], isError: false } } });
  assert.equal(writtenFile(long), "reports/q4.csv");
  assert.equal(mayUndoFile(long), true);
  assert.match(closed(long), /reports\/q4\.csv.*200 lines.*>Open</s);
  assert.match(open(long), /row 1: x.*188 more lines.*Wrote 200 lines/s);
  assert.doesNotMatch(open(long), /invalid/);
});

test("the newest change is the last file written or the Suite's last call, never a write to an address or a failed one", () => {
  const w = (callId: string, path: string, state: StepTool["state"] = "done") => step({ callId, name: "write", state, view: { args: { path, content: "x" } } });
  assert.equal(newestChange([w("a", "a.txt"), w("b", "agent://CountA"), w("c", "c.txt", "failed"), step({ callId: "d", name: "read" })], null), "a");
  assert.equal(newestChange([w("a", "a.txt"), step({ callId: "s", name: "mcp__finance_calc_x" })], "s"), "s");
  assert.equal(newestChange([step({ callId: "d", name: "read" })], null), null);
});

test("nothing the engine's views draw keeps the engine's name: values, keys, details, the summary, live output, the intent", () => {
  const NAME = /\b(omp|oh[- ]my[- ]pi)\b/i;
  const words = "omp update, see https://my.omp.sh";
  const payload = { args: { command: words, "omp key": words, nested: [{ note: words }] }, result: { content: [{ type: "text", text: words }], details: { diff: `+${words}`, meta: { "omp-thing omp": words }, exitCode: 1, toolCommands: [{ tool: "omp thing", mode: "execute", exitCode: 0, args: { q: words }, inner: { answer: words } }] }, isError: false } };
  for (const name of ["bash", "read", "write", "edit", "task", "eval", "grep", "web_search", "todo", "ask", "browser", "github", "something_new"]) {
    for (const state of ["running", "done", "failed"] as const) {
      const t = step({ name, state, intent: words, view: payload });
      const seen = open(t) + closed(t);
      assert.doesNotMatch(seen, NAME, `${name} ${state}`);
    }
  }
  assert.match(JSON.stringify(payload), NAME, "the payload itself is left as it was sent");
});

test("only the step component draws the engine's views, so the wording cannot be passed by", () => {
  const users = readdirSync("src").filter((f) => /\.tsx?$/.test(f) && !/\.test\./.test(f) && /tool-render\/ToolView"/.test(readFileSync(join("src", f), "utf8")));
  assert.deepEqual(users, ["StepView.tsx"]);
});

test("a running step shows what came back so far, a call still being written shows its text, and neither claims a missing argument", () => {
  assert.match(closed(step({ name: "bash", state: "running", view: viewOf({ command: "make" }, "step 1\nstep 2") })), /tv-partial">step 1\nstep 2/);
  const writing = closed(step({ name: "write", state: "running", draft: "path: n.txt\ncontent:\nline one" }));
  assert.match(writing, /line one/);
  assert.doesNotMatch(writing, /invalid/);
  assert.doesNotMatch(closed(step({ name: "write" })), /invalid/, "a chat saved without the arguments shows the name alone");
});

test("a write to an address is not a file of the person's: no Open, no Show in folder", () => {
  for (const path of ["agent://CountA", "local://plan.md", "skill://pdf", "ssh://host/a.txt", "proc://3"]) {
    const t = step({ name: "write", view: viewOf({ path, content: "count to three" }, "Sent") });
    assert.equal(writtenFile(t), null, path);
    assert.equal(mayUndoFile(t), false, path);
    assert.doesNotMatch(closed(t), />Open<|Show in folder|Undo/, path);
  }
  assert.match(closed(step({ name: "write", view: viewOf({ path: "a.txt", content: "x" }, "ok") })), />Open</);
});

test("a Suite's step reads in the Suite's own words with its headline figures under it", () => {
  const priced = step({ name: "mcp__finance_calc_bond_price", view: viewOf({}, '{"cleanPricePct":99.99999,"dv01":1}\n```json\n{}\n```') });
  assert.equal(stepName(priced, finance), "Used LiOS Finance: Bond price");
  assert.deepEqual(headlineOf(priced, finance), [["Price", "100.00 % of face value"]]);
  assert.match(closed(priced, finance), /<th scope="row">Price<\/th><td>100\.00 % of face value/);
  const curve = step({ name: "mcp__finance_calc_yield_curve", state: "running" });
  assert.equal(stepName(curve, finance), "Working out the curve…");
  assert.equal(stepName({ ...curve, state: "done" }, finance), "Worked out the curve");
  assert.equal(headlineOf(curve, finance), null);
});

test("the live line says why, else that it works; a Suite's own words stay", () => {
  assert.equal(activityOf({ name: "bash", intent: "Counting the files" }, []), "Counting the files");
  assert.equal(activityOf({ name: "bash", intent: null }, []), "Working");
  assert.equal(activityOf({ name: "mcp__finance_calc_yield_curve", intent: null }, finance), "Working out the curve…");
});

test("every stylesheet closes each rule it opens: one missing brace puts all that follows under a condition nobody meets", () => {
  for (const file of readdirSync("src").filter((f) => f.endsWith(".css"))) {
    const css = readFileSync(join("src", file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    assert.equal(css.split("{").length, css.split("}").length, file);
  }
});

test("a step says when its long text was shortened, and stops saying so when the next result came whole", () => {
  const view = mergeView({ args: { command: "make" } }, { result: { content: [{ type: "text", text: "a lot" }], isError: false }, resultCut: ["/content/0/text"] });
  assert.match(closed(step({ name: "bash", view })), /shortened here/);
  assert.doesNotMatch(closed(step({ name: "read", view })), /shortened here/, "not under a closed step");
  const whole = mergeView(view, { result: { content: [{ type: "text", text: "done" }], isError: false } });
  assert.doesNotMatch(closed(step({ name: "bash", view: whole })), /shortened here/);
  assert.match(closed(step({ name: "bash", view: mergeView({ ...whole, argsCut: ["/content"] }, { result: whole!.result }) })), /shortened here/, "the call's own cut stays");
});

const search = (callId: string, query: string, more: Partial<StepTool> = {}) => step({ callId, name: "web_search", view: { args: { query } }, ...more });
const pageRead = (path: string, details?: object, text = "x") => step({ name: "read", view: { args: { path }, result: { content: [{ type: "text", text }], details } } as StepTool["view"] });

test("only what follows each other and is of one kind is drawn together, and the order stays", () => {
  const tools = [search("a", "1"), search("b", "2"), pageRead("https://a.example/x"), step({ name: "read", view: { args: { path: "notes.txt" } } }), step({ name: "read", view: { args: { path: "b.txt" } } }), search("c", "3"), pageRead("https://a.example/y"), pageRead("http://a.example/z:1-20")];
  assert.deepEqual(together(tools.map((tool) => ({ tool }))).map((b) => [b.kind, b.steps.length]), [["search", 2], ["page", 1], [null, 1], [null, 1], ["search", 1], ["page", 2]]);
  assert.equal(webKind(step({ name: "eval", view: { args: { language: "js", code: "await tab.click('x')" } } })), "browser");
  assert.equal(webKind(step({ name: "eval", view: { args: { language: "py", code: "print(table.sum())" } } })), null);
  assert.equal(webKind(step({ name: "read", view: { args: { path: "agent://CountA" } } })), null);
  assert.equal(webKind(step({ name: "read", state: "running", draft: "path: https://a.example/x" })), "page", "also while the call is being written, so the step does not change its place when it starts");
});

test("a shut block still shows the step that failed, and one or two steps are drawn without a block", () => {
  const draw = (tools: StepTool[]) => renderToStaticMarkup(<StepBlock kind="search" projectId={null} steps={tools.map((tool, id) => ({ id, role: "tool", text: "", tool: { callId: "c", ...tool } }))} draw={(t) => <StepView key={t.id} tool={t.tool!} modules={[]} undoable={false} />} />);
  const many = draw([search("a", "first question"), search("c", "third question"), search("b", "second question", { state: "failed", view: { args: { query: "second question" }, result: { content: [{ type: "text", text: "refused" }], isError: true } } })]);
  assert.match(many, /Searched the web: 3 questions.*1 did not work.*first question · third question · second question/s);
  assert.equal(many.split('data-testid="step"').length, 2, "one step in sight");
  assert.match(many, /data-state="failed"[^>]*>.*refused/s);
  const refused = draw([search("a", "first question"), search("c", "third question"), search("b", "second question", { view: { args: { query: "second question" }, result: { content: [{ type: "text", text: "Error: refused" }], details: { error: "refused", response: { sources: [] } } } } as StepTool["view"] })]);
  assert.match(refused, /1 did not work.*data-state="failed"/s, "the engine calls a refused search done");
  const two = draw([search("a", "first question"), search("b", "second question")]);
  assert.doesNotMatch(two, /step-block/);
  assert.match(two, /first question.*second question/s);
});

test("sources come from a finished search and from a page that opened, never with another kind of address, and a page is named once", () => {
  const found = (sources: object[], state: StepTool["state"] = "done") => search("a", "q", { state, view: { args: { query: "q" }, result: { content: [], details: { response: { sources } } } } as StepTool["view"] });
  const good = found([{ title: "One", url: "https://a.example/1" }, { title: "", url: "https://a.example/2" }, { title: "Bad", url: "javascript:alert(1)" }, { title: "File", url: "file:///etc/passwd" }, { title: "Hidden", url: "https://a.example/?token=[hidden]" }]);
  assert.deepEqual(webSources(good).map((s) => [s.name, s.url, s.kind]), [["One", "https://a.example/1", "web"], ["a.example/2", "https://a.example/2", "web"]]);
  assert.equal(webSources(good), webSources(good), "the very same list: the line that rests on it is not drawn again");
  assert.deepEqual(webSources(found([{ title: "One", url: "https://a.example/1" }], "failed")), []);
  assert.deepEqual(webSources(pageRead("https://a.example/1:1-40", undefined, "# The page\n\nWords")), [{ name: "The page", url: "https://a.example/1", kind: "page" }]);
  assert.deepEqual(webSources(pageRead("https://a.example:8080", undefined)).map((s) => s.url), ["https://a.example:8080/"], "a port is no line number");
  assert.deepEqual(webSources(pageRead("https://a.example/1", { method: "failed", finalUrl: "https://a.example/1" })), [], "a page that did not open is no source");
  for (const method of ["no-content", "binary", "image-too-large"]) assert.deepEqual(webSources(pageRead("https://a.example/1", { method, finalUrl: "https://a.example/1" })), [], `${method}: nothing that can be read came`);
  assert.equal(webSources(found([{ title: "gpj\u202Egnp\u2066 \u200Fend", url: "https://a.example/1" }]))[0].name, "gpjgnp end", "signs that turn the direction are taken out of a title");
  const all = uniqueSources([{ name: "Report", url: "https://s.example/r" }, ...webSources(pageRead("https://a.example/1")), ...webSources(good)]);
  assert.deepEqual(all.map((s) => s.url), ["https://s.example/r", "https://a.example/1", "https://a.example/2"]);
  const suite = renderToStaticMarkup(<SourceChips sources={[{ name: "Report", url: "https://s.example/r", asOf: "2026-12-31" }]} />);
  assert.match(suite, /^<ul/, "what only Suites say looks as it did");
});

test("code that also does something else than the browser keeps a row of its own", () => {
  const kind = (code: string, language = "js", more: object = {}) => webKind(step({ name: "eval", view: { args: { language, code }, ...more } as StepTool["view"] }));
  assert.equal(kind("const tab = await browser.open({ name: 'a', url: 'https://a.example' });\nprint(await tab.screenshot())"), "browser");
  for (const also of ["await Bun.write('a.txt', 'x')", "fs.rmSync('a')", "await fetch('https://b.example', { method: 'POST' })", "await tool.bash({ command: 'ls' })", "await sh('rm a')", "await sh`rm a`", "await write('a.txt', 'x')", "await import('node:fs')"]) assert.equal(kind(`await tab.click('x');\n${also}`), null, also);
  assert.equal(kind("tab.click('x')", "py"), null, "another language");
  assert.equal(kind("tab.click('x')", "js", { argsCut: ["/code"] }), null, "what the rest of a shortened code does is not known");
});

/** A finished turn as the chat draws it: what stands under the answer. */
const under = (tools: StepTool[], answer: string) => {
  const turns = [{ id: 1, role: "user", text: "ask" }, ...tools.map((tool, n) => ({ id: n + 2, role: "tool", text: "", tool: { ...tool, callId: `c${n}` } })), { id: 90, role: "assistant", text: answer }] as Turn[];
  const html = renderToStaticMarkup(<Transcript turns={turns} modules={[]} projectId={null} sessionId={null} />), from = html.search(/<p class="sources-head"|<ul class="sources"|<button[^>]*class="sources-more"/), all = from < 0 ? "" : html.slice(from);
  const plain = (part: string) => part.replace(/<[^>]*>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "");
  return { sources: [...all.matchAll(/<li>(.*?)<\/li>/gs)].map((m) => plain(m[1])), also: plain(/<button[^>]*class="sources-more".*?<\/button>/s.exec(all)?.[0] ?? ""), hover: [...all.matchAll(/<a class="source"[^>]*title="([^"]*)"/g)].map((m) => m[1]), hrefs: [...all.matchAll(/<a class="source" href="([^"]*)"/g)].map((m) => m[1]) };
};
const finds = (...found: [string, string][]) => search("s", "q", { view: { args: { query: "q" }, result: { content: [], details: { response: { sources: found.map(([title, url]) => ({ title, url })) } } } } as StepTool["view"] });

test("where a source leads is always said: its site beside the title, and its address without a login when it is pointed at", () => {
  const a = under([pageRead("https://ank.example/login", undefined, "# bank.example sign in"), pageRead("https://paypal.com@evil.example/x", undefined, "# Pay evil.example"), pageRead("https://plain.example/page")], "Done.");
  assert.deepEqual(a.sources, ["bank.example sign in|ank.example", "Pay evil.example|evil.example", "plain.example/page"]);
  assert.deepEqual(a.hover, ["ank.example/login", "evil.example/x", "plain.example/page"]);
  assert.deepEqual(a.hrefs, ["https://ank.example/login", "https://evil.example/x", "https://plain.example/page"]);
});

test("a source of the web has a number only when the answer can mean no other: one search and nothing else", () => {
  const found = finds(["One", "https://a.example/1"], ["Bad", "javascript:alert(1)"], ["Three", "https://a.example/3"], ["Four", "https://a.example/4"]);
  assert.deepEqual(under([found], "It rose [3], and [1, 3] agree."), { sources: ["1|One|a.example", "3|Three|a.example"], also: "Also found: 1 page", hover: ["a.example/1", "a.example/3"], hrefs: ["https://a.example/1", "https://a.example/3"] });
  assert.deepEqual(under([found, pageRead("https://b.example/x")], "It rose [3].").sources, ["b.example/x"], "a page was read as well: nobody knows what [3] means");
  assert.deepEqual(under([found, finds(["Two", "https://c.example/2"])], "It rose [1]."), { sources: [], also: "Also found: 4 pages", hover: [], hrefs: [] });
  assert.deepEqual(under([found, step({ name: "mcp__x_y", sources: [{ name: "Report", url: "https://s.example/r" }] })], "It rose [1].").sources, ["1|Report"], "a Suite's own keeps its number");
  assert.deepEqual(under([found], "Take `rows[1]` of it.").sources, [], "a number in a program names nothing");
});

test("under Sources stands what the answer rests on: pages read, pages it names by their whole address, a Suite's own; the rest is only told as found", () => {
  const found = finds(["Start", "https://a.example/"], ["Report", "https://a.example/report"], ["Brackets", "https://a.example/Copper_(metal)"], ["Bare", "https://b.example"]);
  assert.deepEqual(under([found, finds(["Two", "https://c.example/2"])], "See [it](https://a.example/report), https://a.example/Copper_(metal), and (https://b.example)."), { sources: ["Report|a.example", "Brackets|a.example", "Bare|b.example"], also: "Also found: 2 pages", hover: ["a.example/report", "a.example/Copper_(metal)", "b.example"], hrefs: ["https://a.example/report", "https://a.example/Copper_(metal)", "https://b.example/"] });
  assert.equal(under([finds(["One", "https://a.example/1"]), pageRead("https://a.example/1", undefined, "# One")], "Done.").also, "", "a page that was read is not told once more as found");
});
