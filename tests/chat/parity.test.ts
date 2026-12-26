import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { everything } from "./facts";
import { setShowsAll } from "../../src/expandAll";

// Build 16 drew the closed look; a new window starts with the work shown.
setShowsAll(false);

// The chat shows what it showed in build 16: the same text in the same order, the same buttons, the same things open. What was added on purpose is marked `data-added` in the page.
// as-main.json was written by scripts/window/chat-as-main.sh from main's own code. It changes only when main changes, never to make this pass.
const then = JSON.parse(readFileSync("tests/chat/as-main.json", "utf8")) as Record<string, string[][]>, now = everything();
// Streams recorded after build 16 have nothing to be compared with; none of its own may be missing.
test("every stream of build 16 was played", () => assert.deepEqual(Object.keys(then).filter((name) => !Object.hasOwn(now, name)), []));
/** Changed on the owner's word (24 December 2026): the line under an answer says in words how long it took and what it cost. Its hint still says all of it, the tokens to the last one, and is compared as it was. */
const OLD_LINE = /^(?:\S+ \u00b7 )?[\d.]+[KM]? tok(?: \u00b7 <?\$[\d.]+)? this turn$/, NEW_LINE = /^(?:less than a second|1 second|\d+ seconds|\d+ (?:min|h)(?: \d+ (?:s|min))?|[\d.]+[KM]? tokens)?(?:(?:^| \u00b7 )(?:less than )?\$[\d.]+)?$/;
const line = (all: string[][], is: RegExp) => all.map((part) => part.map((words) => (words && is.test(words) ? "{the turn's line}" : words)));
/** Changed on the owner's word (25 December 2026): why a turn failed is said in our words, the engine's line stands behind "Details". */
const FAILED = "Retry failed after 2 attempts: ECONNRESET: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()";
const ours = (all: string[][]) => all.map((part) => part.flatMap((words) => (words === FAILED ? ["The AI could not be reached. Check your internet connection and try again.", "[details]", "[summary]", "Details", FAILED] : [words])));
for (const name of Object.keys(then)) test(`the chat of build 16, whole: ${name}`, () => assert.deepEqual(line(now[name], NEW_LINE), ours(line(then[name], OLD_LINE))));
