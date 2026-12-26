// F08b: the next message, suggested as the engine's terminal does it (`composer.predictions`, not reachable over the host's protocol). The host asks
// with `/lios-suggest` only when it may (not paused, within the limits, nothing running); the answer comes back as a status with the key
// `lios-suggest`. Nothing is added to the chat; the request is written to the session's usage ledger, so the limits count it.

// The engine's own words (`prompts/system/composer-prediction-user.md`, pin 19.8.14): compare them at every pin move.
export const ASK = `<composer-prediction>
Predict the user's next message in this conversation. Reply with that message only, exactly as the user would type it.
- Write as the user: their voice, language, tone, and typical length, judged only from messages they typed themselves. Mirror how they phrase requests.
- Follow up on the latest assistant reply: approve, redirect, ask for the next step, or report a result.
- One line. No quotes, preamble, or markdown.
- Keep it short; usually under 20 words.
- The user is the person at the keyboard. Messages attributed to another agent, session, or tool are relayed, not theirs: \`<irc>\` blocks, and pasted notes headed with a sender (e.g. "Note from the build session: …", "From LEAD: …"). Never predict a relay or write in its sender's voice.
- No confident guess: reply exactly NO_PREDICTION
</composer-prediction>`;
const MOST = 140;

export default function suggest(pi) {
  let running;
  const cancel = () => { running?.abort(); running = undefined; };

  async function ask(ctx) {
    cancel();
    if (!ctx.hasUI || !ctx.model || !ctx.runEphemeralTurn) return;
    // Only after an answer that ran to its end.
    const last = ctx.sessionManager.getBranch().findLast((e) => e.type === "message" && e.message?.role === "assistant");
    if (last?.message.stopReason !== "stop") return;
    const abort = (running = new AbortController());
    const sessionId = ctx.sessionManager.getSessionId(), leafId = ctx.sessionManager.getLeafId();
    try {
      const { replyText } = await ctx.runEphemeralTurn({
        promptText: ASK,
        maxTokens: /budget/.test(ctx.model.thinking?.mode ?? "") ? undefined : 4096,
        minimizeEffort: true,
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(15_000)]),
        onUsage: (m) => ctx.sessionManager.appendModelUsage?.({ purpose: "composer-prediction", api: m.api, provider: m.provider, model: m.model, usage: m.usage, stopReason: m.stopReason, errorMessage: m.errorMessage }, { sessionId, parentId: leafId }),
      });
      const line = replyText.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
      if (!abort.signal.aborted && line && line !== "NO_PREDICTION" && line.length <= MOST) ctx.ui.setStatus("lios-suggest", JSON.stringify({ text: line }));
    } catch { /* no suggestion is no harm: the box simply stays empty */ }
    finally { if (running === abort) running = undefined; }
  }

  pi.registerCommand("lios-suggest", { description: "LiOS: suggest the next message", handler: (_args, ctx) => { void ask(ctx); } });
  // A message of the person makes a suggestion moot.
  pi.on("before_agent_start", cancel);
}
