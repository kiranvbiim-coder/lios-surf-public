import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Modes } from "./Modes";
import { afterAnswer, fromState, MODES, standing } from "./modesLogic";

// The engine's words, as commands_answer.rs heard them from the engine itself (log 20261224-033512).
const INFO = "Session: fd21\nTitle: undefined\nCWD: .\nFast tier: off\nSlow mode: off\nComputer use: disabled\nComputer prelude: inactive";

test("what is on is read from the engine's own answers, and nothing is said that it did not say", () => {
  assert.deepEqual(afterAnswer({}, INFO), { fast: false, ultrafast: false, slow: false, computer: false });
  assert.deepEqual(afterAnswer({ advisor: true }, "Extended context enabled."), { advisor: true, context: true });
  assert.deepEqual(afterAnswer({}, "Advisor is disabled."), { advisor: false });
  assert.deepEqual(afterAnswer({}, "Advisor setting enabled, but no model is assigned to the 'advisor' role."), { advisor: false }, "switched on without a model it does nothing");
  assert.deepEqual(afterAnswer({}, "Advisor is enabled (a/b). Context: 1%. Spend: $0."), { advisor: true });
  assert.deepEqual(afterAnswer({}, "Skill listing: on (session override; default from the skillful setting)."), { skills: true });
  assert.deepEqual(afterAnswer({}, "Prewalk already off for this session; keeping the active model."), { prewalk: false });
  assert.deepEqual(afterAnswer({}, "Ultrafast is unavailable for lios-fixture."), { ultrafast: false });
  assert.deepEqual([afterAnswer({}, "Fast tier: Ultrafast"), afterAnswer({}, "Fast tier: Fast (priority)")], [{ fast: false, ultrafast: true }, { fast: true, ultrafast: false }]);
  assert.deepEqual(afterAnswer({}, "Usage: /fast [on|off]\nCheck status with /session info."), {}, "a usage line is no state");
  assert.equal(standing(undefined), "Not asked yet");
});

// What `/slow` answers (engine, slash-commands/builtin-modes.ts, runSlowCommand).
const SLOW_ON = "Slow mode on: requests use the flex tier (lower cost, higher latency).", SLOW_CLAUDE = "Slow mode on: continuing at low priority until your limit resets at 14:00. Your weekly limit still applies, and responses may pause while waiting for spare capacity.";

test("Slow is known from the answers to its own switch", () => {
  for (const a of [SLOW_ON, SLOW_CLAUDE, "Slow mode: flex tier", "Slow mode: low priority at the Claude session limit"]) assert.deepEqual(afterAnswer({ slow: false }, a).slow, true, a);
  for (const a of ["Slow mode off.", "Slow mode off: at your Claude usage limit, requests may get a short wrap-up allowance, then wait for the limit to reset.", "Slow mode: off", "The current model has no slow mode: /slow uses the flex tier on OpenAI/Google models and low priority on Anthropic subscriptions."]) assert.deepEqual(afterAnswer({ slow: true }, a).slow, false, a);
});

test("Fast and Ultrafast are one thing with two speeds: never both on", () => {
  assert.deepEqual(afterAnswer({ ultrafast: true }, "Fast mode enabled."), { fast: true, ultrafast: false });
  assert.deepEqual(afterAnswer({ fast: true }, "Ultrafast mode enabled."), { fast: false, ultrafast: true });
  assert.deepEqual(afterAnswer({ ultrafast: true }, "Fast mode disabled."), { fast: false, ultrafast: false }, "/fast off ends both");
  // The state of the chat says "fast" for both, so which one it is is not known.
  assert.deepEqual(fromState({}, { fastModeEnabled: true }), { fast: undefined, ultrafast: undefined });
  assert.deepEqual(fromState({ ultrafast: true }, { fastModeEnabled: true, slowModeEnabled: false }), { ultrafast: true, slow: false });
  assert.deepEqual(fromState({ fast: true }, { fastModeEnabled: false }), { fast: false, ultrafast: false });
  assert.deepEqual(fromState({ slow: true }, null), { slow: true });
});

test("what holds for every chat says so", () => {
  assert.deepEqual(MODES.filter((m) => m.always?.includes("For all chats, until you switch it off")).map((m) => m.id), ["context", "browser"]);
  assert.ok(MODES.find((m) => m.id === "context")!.always!.includes("Every later chat can cost more"));
});

test("every mode has both ways, and mouse and keyboard say that the person is asked first", () => {
  for (const m of MODES) assert.ok(m.on && m.off, m.id);
  assert.ok(MODES.find((m) => m.id === "computer")!.always!.includes("asks you in the chat before it begins"));
  const html = renderToStaticMarkup(<Modes ready working={false} onChanged={() => {}} start={{ computer: true, fast: false }} />);
  assert.ok(html.includes("Switch off: Mouse and keyboard") && !html.includes("Switch on: Mouse and keyboard"));
  assert.ok(html.includes("Switch on: Fast") && !html.includes("Switch off: Fast"), "only what changes something is offered");
  assert.ok(html.includes("Not asked yet") && html.includes("Switch on: A second AI") && html.includes("Switch off: A second AI"), "not known: both ways are there");
});
