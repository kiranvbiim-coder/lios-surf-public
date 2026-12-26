/** No sentence of the engine reaches a normal person as it stands: what it says is told in our words, its own line stays behind "Details" (developer view shows it
 *  as it is). The kinds are listed in docs/design/ENGINE-WORDS.md. */

export interface Said { text: string; tone: "info" | "warning" | "error"; /** A button to choose another AI stands with it. */ chooseAi?: boolean; /** The company's own limit is used up: the line also says whose and when it is new. */ limit?: boolean }

const LONG = "This chat has got long, older parts are being shortened.";
const TOO_MUCH = "This is more than this AI can take in at once. Choose another AI, or start a new chat.";

/** The engine's own inner talk carries its kind before a colon; these kinds are about the engine's workings, not about the person's job. */
const INNER = /^(compaction|snapcompact|advisor|prewalk|mnemopi|hindsight|auto-learn|plan-yolo|schedule|task|text-tool-calls|extensions|collab|agent-end): /;
/** Its few sentences that carry no kind. */
const INNER_BARE = /^(Failed to apply .* settings|Failed to rebuild the system prompt|Fast mode was refused|Priority\/fast mode rejected|No available account offers the selected service tier|Unknown secret reference|Auto-redeemed|A saved .* reset|.* reset for .* reported nothing to reset|.* auto-redeem for .* failed)/i;
/** Words only a programmer reads: setting names with dots, codes_in_snake_case, stack lines, raw data. */
const FOR_DEVELOPERS = /\b[a-z]+\.[a-z]+[A-Z]\w*|\b[a-z]+_[a-z_]+\b|\n\s+at |\{\s*"\w+"\s*:/;

/** A note on the way. "as-is": it is what an add-on, a command or a Suite says, and stands as it was said. Null: only the engine is concerned. */
export function noticeWords(message: string, level: string | undefined): Said | "as-is" | null {
  const tone = level === "error" ? "error" : level === "warning" ? "warning" : "info";
  const say = (text: string, t: Said["tone"] = tone, chooseAi?: boolean): Said => ({ text, tone: t, ...(chooseAi ? { chooseAi } : {}) });
  if (message.startsWith("pictures: ")) return say(message.slice("pictures: ".length), tone, true);
  if (!INNER.test(message) && !INNER_BARE.test(message)) return tone !== "info" && FOR_DEVELOPERS.test(message) ? say("Something did not work as it should. The answer may still come.") : "as-is";
  if (/cannot create headroom|reduce fixed context|alone exceed/i.test(message)) return say("This AI holds too little for LiOS-Surf. Choose another AI.", "error", true);
  if (/^(compaction|snapcompact): /.test(message)) return tone === "info" ? say(LONG) : say("This chat has got long and could not be shortened enough. Start a new chat, or choose another AI.", "warning", true);
  if (/fast mode|service tier/i.test(message)) return say("Faster answers are not offered for this AI, so it answers at the normal speed.");
  if (/reset|auto-redeem/i.test(message)) return say("A saved reset of your AI limit was looked after.");
  if (/^advisor: /.test(message)) return say(/quota|exhausted/i.test(message) ? "The second AI has reached its limit and rests." : "The second AI is not available for this.");
  if (/^(mnemopi|hindsight): /.test(message)) return tone === "info" ? null : say("What LiOS remembers could not be used this time.");
  if (/secret reference/i.test(message)) return say("A saved secret was not found.");
  if (/^Failed to /.test(message)) return say("A setting could not be applied.");
  if (/^schedule: /.test(message)) return say("A job set for a time could not be started.", "error");
  return tone === "info" ? null : say("Something did not work as it should. The answer may still come.");
}

/** Why a turn failed, as the engine or the AI company said it. */
export function errorWords(error: string): Said {
  const say = (text: string, chooseAi?: boolean, limit?: boolean): Said => ({ text, tone: "error", ...(chooseAi ? { chooseAi } : {}), ...(limit ? { limit } : {}) });
  if (/too small for LiOS-Surf/i.test(error)) return say(error, true);
  if (/context.{0,20}(size|length|window)|too long|maximum context|context_size_exceeded/i.test(error)) return say(TOO_MUCH, true);
  if (/\b401\b|unauthori[sz]ed|invalid.{0,10}(api[ _-]?key|token)|authentication|expired token/i.test(error)) return say("The AI company did not accept your sign-in. Sign in again under Account and model.", true);
  if (/\b429\b|rate.?limit|quota|usage limit|insufficient.{0,12}(credit|balance|funds)/i.test(error)) return say("The AI company says you have reached its limit for now. What is done stays done: choose another AI or wait, then press Try again.", true, true);
  if (/\b(500|502|503|504|529)\b|overloaded|server error|unavailable/i.test(error)) return say("The AI company is busy or has a problem right now. Try again in a moment.");
  if (/fetch failed|ECONN|ENOTFOUND|EAI_AGAIN|network|socket|timed? ?out|connection/i.test(error)) return say("The AI could not be reached. Check your internet connection and try again.");
  if (/model.{0,30}(not found|not supported|does not exist|not available)|no model/i.test(error)) return say("This AI model is not available to you. Choose another AI.", true);
  // Plain words of the host, an add-on or a company stand as they are; only a line for programmers is put into ours.
  return FOR_DEVELOPERS.test(error) || /\b\w*(Error|Exception):/.test(error) ? say("The AI could not finish this. Try again, or choose another AI.", true) : say(error);
}
