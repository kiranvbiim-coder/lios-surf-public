import assert from "node:assert/strict";
import test from "node:test";
import { run, silent } from "./silent-errors.mjs";

test("no failure outside the tests is swallowed without a word", () => {
  assert.deepEqual(run(), []);
});

test("an ignored result is found, one with its reason is not", () => {
  assert.deepEqual(silent('fn a() {\n    let _ = save();\n}\n'), [2]);
  assert.deepEqual(silent('fn a() {\n    save().ok();\n}\n'), [2]);
  assert.deepEqual(silent('fn a() {\n    let _ =\n        save();\n}\n'), [2]);
  assert.deepEqual(silent('fn a() {\n    let _ = save(); // ignored: the next line looks\n    // ignored: as above\n    let _ = save();\n}\n'), []);
  assert.deepEqual(silent('fn a() {\n    let _ = save(); // ignored:\n}\n'), [2], "a reason has words");
});

test("a value that is used, a name only some builds need, and tests are left alone", () => {
  assert.deepEqual(silent("fn a() {\n    let x = read().ok();\n    let y =\n        read()\n            .ok();\n    let _ = (project, session);\n    let _ = path;\n}\n"), []);
  assert.deepEqual(silent('fn a() {\n    let _ = one();\n}\n\n#[cfg(test)]\nmod tests {\n    fn b() {\n        let _ = two();\n        let s = r#"\n}\n"#;\n        let _ = three();\n    }\n}\n\nfn c() {\n    let _ = four();\n}\n'), [2, 17]);
});
