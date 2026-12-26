// The host's own lines as main's window draws them: what the host writes for the window to translate never reaches a person as it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { NoteLine } from "./Extras";

test("until when a limit holds is a time of day or a day, never the host's @<number>", () => {
  for (const wait of [60_000, 97 * 60_000, 26 * 3_600_000, 9 * 86_400_000]) {
    const text = `anthropic/opus is at its limit until @${Date.now() + wait}. openai/gpt goes on.`;
    const shown = renderToStaticMarkup(<NoteLine tone="info" source="model" text={text} detail="usage limit" />);
    assert.match(shown, /is at its limit until (tomorrow |\d+ \w+ )?\d\d:\d\d\. /);
    assert.doesNotMatch(shown, /@|\d{6}/);
  }
  assert.match(renderToStaticMarkup(<NoteLine tone="info" source="account" text="Went on with another of your Claude accounts" detail="This happens when…" />), /<summary>Why<\/summary>/);
});
