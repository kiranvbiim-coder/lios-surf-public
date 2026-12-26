import assert from "node:assert/strict";
import test from "node:test";
import { oneAtATime } from "./oneAtATime";
import { osFrom } from "./windowChrome";

const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("an old answer never replaces a newer one, however long it takes", async () => {
  // The first answer (still full screen) takes longest: asked side by side it would come last and stay.
  const answers: [boolean, number][] = [[true, 40], [false, 5], [false, 1]];
  let asked = 0, open = 0, most = 0, shown: boolean | null = null;
  const size = oneAtATime(async () => { const [is, ms] = answers[Math.min(asked++, 2)]; most = Math.max(most, ++open); await later(ms); open--; return is; }, (is) => { shown = is; });
  size(); await later(5); size(); size();
  await later(120);
  assert.equal(shown, false);
  assert.equal(most, 1, "only one question is on its way");
});

test("two hundred events of a dragged edge ask far fewer times, and once more at the end", async () => {
  let asked = 0;
  const size = oneAtATime(async () => { asked++; await later(1); return asked; }, () => {}, { after: 60 });
  for (let i = 0; i < 200; i++) { size(); if (i % 20 === 0) await later(1); }
  await later(30);
  const during = asked;
  assert.ok(during >= 2 && during <= 20, `asked ${during} times`);
  await later(80);
  assert.equal(asked, during + 1, "asked once more when all is quiet");
});

test("a question without an answer does not stop the next one", async () => {
  let asked = 0, shown = 0;
  const size = oneAtATime(async () => { if (++asked === 1) throw new Error("gone"); return asked; }, (n) => { shown = n; });
  size(); await later(5); size(); await later(5);
  assert.equal(shown, 2);
});

test("the three web views are told apart", () => {
  assert.equal(osFrom("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)"), "macos");
  assert.equal(osFrom("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0"), "windows");
  assert.equal(osFrom("Mozilla/5.0 (X11; Ubuntu; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"), "linux");
});
