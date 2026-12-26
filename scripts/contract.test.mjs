import assert from "node:assert/strict";
import test from "node:test";
import { differences, lost, sources } from "./contract.mjs";

const all = sources();
/** The same tree with one text changed; the change must hit. */
const but = (key, from, to) => {
  assert.ok(all[key].includes(from), `${key} has no ${from}`);
  return differences({ ...all, [key]: all[key].replace(from, to) });
};

test("the window and the host name the same commands, events and fields", () => {
  assert.deepEqual(differences(all), []);
});

test("a name that is missing on either side is found", () => {
  assert.deepEqual(but("lib", "ipc::end_command,", ""), ["command end_command: the window calls it, the host does not register it"]);
  assert.deepEqual(but("window", '"end_command"', "name"), ["command end_command: the host registers it, no screen calls it"]);
  assert.deepEqual(but("events", "SessionSettled,", ""), ["UiEvent sessionSettled: src/ipc.ts waits for it, the host never sends it"]);
  assert.deepEqual(but("ipc", '  | { kind: "sessionSettled" }\n', ""), ["UiEvent sessionSettled: the host sends it, src/ipc.ts does not know it"]);
  assert.deepEqual(but("ipc", '  | { type: "editor"; title: string; prefill: string; /** A short answer: Enter sends it. */ enterSends?: boolean }\n', ""), ["Dialog editor: the host sends it, src/ipc.ts does not know it"]);
});

test("a call is seen through the wrapper of the open chat and in every folder of the page", () => {
  const both = (name) => ["command gone_away: the window calls it, the host does not register it", `command ${name}: the host registers it, no screen calls it`];
  for (const [call, name] of [['inChat<PromptView>("send_prompt"', "send_prompt"], ['invoke("team_part_print"', "team_part_print"]]) assert.deepEqual(but("window", call, call.replace(name, "gone_away")), both(name));
});

test("a field is held to its name, also one that is renamed or comes from a flattened struct", () => {
  assert.deepEqual(but("ipc", "awaitingBackgroundWork: boolean", "awaiting: boolean"), ["UiEvent agentYielded: src/ipc.ts lacks the field awaitingBackgroundWork", "UiEvent agentYielded: the host never sends the field awaiting"]);
  assert.deepEqual(but("events", '#[serde(rename = "timeoutMs"', '#[serde(rename = "timeout_ms"'), ["Dialog select: src/ipc.ts lacks the field timeout_ms", "Dialog select: the host never sends the field timeoutMs"]);
  assert.deepEqual(but("structs", "pub elapsed_ms: Option<u64>", "pub took_ms: Option<u64>"), ["UiEvent turnTook: src/ipc.ts lacks the field tookMs", "UiEvent turnTook: the host never sends the field elapsedMs"]);
  // What `#[serde(skip)]` keeps in the host is not a field for the window.
  assert.deepEqual(but("ipc", 'kind: "toolStart"; id: string;', 'kind: "toolStart"; auditArgs: string; id: string;'), ["UiEvent toolStart: the host never sends the field auditArgs"]);
});

test("a command that only some builds have is named as such", () => {
  assert.deepEqual(but("lib", "            #[cfg(feature = \"support-terminal\")]\n            ipc::terminal_open", "            ipc::terminal_open"), ["command terminal_open: in every build, the list in scripts/contract.mjs says otherwise"]);
});

test("lines of main that a branch lost are counted, indented differently or doubled ones too", () => {
  assert.deepEqual(lost("a1\n  b1\n\n}\n", "  a1\nb1\n"), []);
  assert.deepEqual(lost("a1\na1\nb1\n", "a1\nc1\n"), ["a1", "b1"]);
});
