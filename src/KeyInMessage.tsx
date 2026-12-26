import { useState } from "react";
import { keysLeftOut, sendWithItsKey, type Attachment } from "./ipc";
import { Button } from "./kit/parts";
import { ux } from "./uxText";

/** A message the host held back because a key stands in it (`HOLDS_A_KEY` in engine.rs). */
export interface KeyAsk { message: string; images: Attachment[]; /** The way it was going when it was held. */ send: (message: string) => void; back: () => void }

export const heldForKey = (e: unknown): boolean => String(e).includes("holds what looks like a key");

/** Nothing has been sent yet: the person says how it goes on. */
export function KeyInMessage({ ask, onDone }: { ask: KeyAsk; onDone: () => void }) {
  const [problem, setProblem] = useState<string>();
  const go = (what: Promise<string>) => void what.then((message) => { onDone(); ask.send(message); }, () => setProblem(ux.keyNotSent));
  return <div className="banner" role="alert" data-testid="key-in-message" data-added="">{problem ?? ux.keyInMessage}{" "}
    <Button dense main onClick={() => go(keysLeftOut(ask.message))}>{ux.keyLeaveOut}</Button>{" "}
    <Button dense onClick={() => go(sendWithItsKey(ask.message).then(() => ask.message))}>{ux.keySendIt}</Button>{" "}
    <Button dense quiet onClick={() => { onDone(); ask.back(); }}>{ux.keyBack}</Button>
  </div>;
}
