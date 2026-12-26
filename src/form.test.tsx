import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { answers, complaint, digitOption, first, ownWords, picked, progress } from "./formAnswers";
import { FormDialog, notesText } from "./Form";
import { parseHtmlForm } from "./vendor/omp-form/form";

const FORM = `<form><p>Sessions are lost on restart.</p>
<fieldset><legend>Session store</legend><label><input type="radio" name="store" value="sqlite" checked> SQLite</label><label><input type="radio" name="store" value="redis"> Redis</label><label><input type="radio" name="store" value="x" disabled> Gone</label></fieldset>
<fieldset><legend>Which parts?</legend><label><input type="checkbox" name="parts" value="a"> A</label><label><input type="checkbox" name="parts" value="b"> B</label></fieldset>
<p>Region</p><select name="region"><option value="eu">Europe</option><option value="in">India</option></select>
<label>Days <input type="number" name="days" value="30" min="1" required></label><label>Site <input type="url" name="site"></label><input type="hidden" name="h" value="1">
<label><input type="checkbox" name="sure" value="yes"> I am sure</label></form>`;
const form = parseHtmlForm(FORM);
const at = (name: string) => form.fields.findIndex((f) => f.name === name);

test("untouched, the form sends what the AI recommended; the person's own words are an answer of every group", () => {
  assert.deepEqual({ ...answers(form, first(form)) }, { store: "sqlite", parts: [], region: "eu", days: 30, site: "" });
  const mine = first(form);
  mine[at("store")] = ownWords(form.fields[at("store")], mine[at("store")], "Postgres");
  mine[at("parts")] = ownWords(form.fields[at("parts")], picked(form.fields[at("parts")], mine[at("parts")], 1), "C ");
  assert.deepEqual([answers(form, mine).store, answers(form, mine).parts], ["Postgres", ["b", "C"]]);
  // Going back to an option takes the words' place, but keeps them in the box.
  const back = picked(form.fields[at("store")], mine[at("store")], 1);
  assert.deepEqual([back.other, answers(form, mine.map((g, i) => (i === at("store") ? back : g))).store], ["Postgres", "redis"]);
});

test("an answer that breaks a rule is complained about and sent all the same", () => {
  const given = first(form);
  given[at("days")] = { ...given[at("days")], text: "0" };
  given[at("site")] = { ...given[at("site")], text: "not a page" };
  assert.match(complaint(form.fields[at("days")], given[at("days")], false)!, /at least 1/);
  assert.equal(complaint(form.fields[at("days")], { ...given[at("days")], text: "" }, false), undefined, "an empty box is not complained about before it was left");
  assert.deepEqual([answers(form, given).days, answers(form, given).site], [0, "not a page"]);
  assert.deepEqual(progress(form, given), { done: 2, of: 6 });
});

test("own words that are an option's own value never cost the whole form", () => {
  const form = parseHtmlForm('<form><fieldset><legend>Which?</legend><label><input type="checkbox" name="w" value="a" checked> A</label><label><input type="checkbox" name="w" value="b" checked disabled> B</label></fieldset></form>');
  const start = first(form);
  assert.deepEqual(answers(form, start).w, ["a"], "an option that is off is not sent");
  assert.deepEqual(answers(form, [ownWords(form.fields[0], start[0], "a")]).w, ["a"]);
  assert.deepEqual(answers(form, [ownWords(form.fields[0], start[0], "b")]).w, ["a", '"b"']);
});

test("the digits choose what is numbered: options that are off are passed over", () => {
  const f = form.fields[at("store")];
  assert.deepEqual(["1", "2", "3", "0", "a"].map((k) => digitOption(f, k)), [0, 1, null, null, null]);
});

test("every question stands on the page with its own place for other words, and nothing of the page's own forms", () => {
  const html = renderToStaticMarkup(<FormDialog html={FORM} answer={() => {}} />);
  for (const said of ["Sessions are lost on restart.", "Session store", "SQLite", "Which parts?", "Region", "Days", "I am sure"]) assert.ok(html.includes(said), said);
  assert.equal(html.match(/aria-label="Your own answer/g)?.length, 2, "one for each group, none for the list and the single tick");
  assert.doesNotMatch(html, /<iframe|<form|<select/);
});

test("pictures from the net are named, not loaded; a drawing cannot run", () => {
  const html = renderToStaticMarkup(<FormDialog html={`<form><img src="https://x.example/a.png" alt="A chart"><svg aria-label="Plan"><script>go()</script><rect width="9"/></svg><label><input name="a"></label></form>`} answer={() => {}} />);
  assert.ok(html.includes("A chart") && !html.includes("x.example"), html);
  assert.match(html, /<img[^>]*src="data:image\/svg\+xml/);
});

test("yes/no cards are one at a time, and a card that was passed over is left out", () => {
  const deck = `<form><p>Fix which?</p><booldeck yes="Fix" no="Ignore"><card name="n1"><p>Slow orders</p></card><card name="n2"><p>Old badge</p></card></booldeck></form>`;
  const html = renderToStaticMarkup(<FormDialog html={deck} answer={() => {}} />);
  assert.ok(html.includes("Slow orders") && html.includes("Fix") && html.includes("Ignore") && html.includes("Skip") && !html.includes("Old badge"));
});

/** Everything a page could use to run, load or leave, as a question of the AI. The host believes the window that a press was real, so nothing of this may ever become more than words. */
const HOSTILE = readFileSync("tests/hostile-form.html", "utf8"); // the same text goes into the real page: scripts/window/hostile.mjs

test("a hostile form is only words and fields", () => {
  const page = renderToStaticMarkup(<FormDialog html={HOSTILE} projectId="p" answer={() => {}} />);
  assert.match(page, /Which town\?/); assert.match(page, /value="Pala"/); // the question is still there to be answered
  const tags = [...page.matchAll(/<([a-z][a-z0-9-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi)].map(([, name, rest]) => ({ name: name.toLowerCase(), attributes: [...rest.matchAll(/([^\s=\/]+)(?:="([^"]*)")?/g)].map(([, k, v]) => [k.toLowerCase(), v ?? ""]) }));
  assert.ok(tags.length > 10, "the page was read");
  for (const { name, attributes } of tags) {
    assert.ok(!["script", "iframe", "object", "embed", "base", "meta", "link", "style", "form", "a", "frame"].includes(name), `<${name}> is drawn`);
    for (const [k, v] of attributes) {
      assert.ok(!/^on|^(action|formaction|srcdoc|ping|autofocus)$/.test(k), `${name} has ${k}`);
      if (["src", "href", "xlink:href", "srcset", "data", "poster"].includes(k)) assert.match(v, /^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i, `${name} loads ${v.slice(0, 80)}`);
      assert.ok(!/^\s*(javascript|vbscript):|^\s*data:text/i.test(v), `${name} ${k} is ${v.slice(0, 80)}`);
    }
  }
});

test("the notes beside the answers go to the AI with their question, empty ones not at all", () => {
  assert.equal(notesText(new Map([["Where?", " only until March "], ["What else?", " "]])), "My notes on the answers I just gave:\n- Where?: only until March");
  assert.equal(notesText(new Map([["Where?", ""]])), "");
});
