// The add-on that takes the person's `$` lines to the chat's own Python, on a made-up engine: what goes there, what stays with bash, and that nothing runs twice.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

const { default: addOn } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL("./python-session.js", import.meta.url), "utf8"))}`);
const line = (code) => `python3 - <<'LIOS_PY'\n${code}\nLIOS_PY`;

/** An engine of its own with one chat; `ran` is everything that ran in it. */
function engine({ version = "19.8.2", without, python = async () => ({ output: "ok", exitCode: 0, cancelled: false, truncated: false, totalLines: 1, totalBytes: 2, outputLines: 1, outputBytes: 2, displayOutputs: [] }) } = {}) {
  const ran = [];
  class AgentSession {
    async executeBash(command, _chunk, options) { ran.push(["bash", command, options]); return { output: "from bash" }; }
    async executePython(code, _chunk, options) { ran.push(["python", code, options]); return python(); }
    abortBash() { ran.push(["stop bash"]); }
    abortEval() { ran.push(["stop python"]); }
  }
  if (without) delete AgentSession.prototype[without];
  const pi = { pi: { VERSION: version, AgentSession } };
  addOn(pi);
  addOn(pi); // a helper loads it once more
  return { ran, chat: new AgentSession() };
}

test("the window's snippet, whole, goes to Python once, with its lines and whether the AI may read it", async () => {
  const { ran, chat } = engine();
  const got = await chat.executeBash(line("a = 1\nprint(a)"), undefined, { excludeFromContext: true });
  assert.deepEqual(ran, [["python", "a = 1\nprint(a)", { excludeFromContext: true }]]);
  assert.deepEqual(got, { output: "ok", exitCode: 0, cancelled: false, truncated: false, totalLines: 1, totalBytes: 2, outputLines: 1, outputBytes: 2 });
});

test("a text that only holds such a snippet stays a command", async () => {
  const { ran, chat } = engine();
  const near = ["ls", `cd x; ${line("a")}`, `${line("a")}\nls`, `${line("a")} `, "python3 - <<'LIOS_PY'\nLIOS_PY", line("a").replace("python3", "python"), undefined];
  for (const text of near) await chat.executeBash(text);
  assert.deepEqual(ran.map(([way]) => way), near.map(() => "bash"));
});

test("another engine, or one without the names, runs it as before", async () => {
  for (const other of [{ version: "19.8.3" }, { without: "executePython" }, { without: "abortEval" }]) {
    const { ran, chat } = engine(other);
    await chat.executeBash(line("a"));
    assert.deepEqual(ran, [["bash", line("a"), undefined]]);
  }
  for (const pi of [{}, { pi: {} }, { pi: { VERSION: "19.8.2" } }]) addOn(pi);
});

test("a snippet that broke off is not run again through bash", async () => {
  const { ran, chat } = engine({ python: async () => { throw new Error("gone"); } });
  await assert.rejects(chat.executeBash(line("pay()")), /gone/);
  assert.deepEqual(ran.map(([way]) => way), ["python"]);
});

test("a Stop for commands reaches a running snippet, and no Python step of the AI", async () => {
  let end;
  const { ran, chat } = engine({ python: () => new Promise((done) => { end = () => done({ output: "" }); }) });
  chat.abortBash();
  assert.deepEqual(ran, [["stop bash"]]);
  const running = chat.executeBash(line("wait()"));
  chat.abortBash();
  end();
  await running;
  chat.abortBash();
  assert.deepEqual(ran.map(([way]) => way), ["stop bash", "python", "stop bash", "stop python", "stop bash"]);
});
