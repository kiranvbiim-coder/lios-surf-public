/** What the sign-in window shows, as a pure function of what the app host says (design note O). No clicks, no timers. */

export type SignInEvent =
  | { state: "waiting"; providerName: string; instructions: string | null; pasteReady: boolean; showPaste: boolean; device: boolean; keyTitle: string | null }
  | { state: "connected"; provider: string; providerName: string; account: string | null; model: { provider: string; id: string; name: string } | null; path: string; seconds: number; standing: "first" | "another" | "again" }
  | { state: "noModel"; providerName: string; account: string | null; message: string }
  | { state: "failed"; message: string }
  | { state: "cancelled" };

export type SignInView =
  | { phase: "idle" }
  | { phase: "waiting"; providerName: string; instructions: string | null; pasteReady: boolean; showPaste: boolean; device: boolean; keyTitle: string | null }
  | { phase: "connected"; providerName: string; account: string | null; modelName: string | null }
  | { phase: "noModel"; message: string }
  | { phase: "failed"; message: string }
  | { phase: "cancelled" };

export const IDLE: SignInView = { phase: "idle" };

export function reduceSignIn(_: SignInView, e: SignInEvent): SignInView {
  switch (e.state) {
    case "waiting": return { phase: "waiting", providerName: e.providerName, instructions: e.instructions, pasteReady: e.pasteReady, showPaste: e.showPaste, device: e.device, keyTitle: e.keyTitle };
    case "connected": return { phase: "connected", providerName: e.providerName, account: e.account, modelName: e.model?.name ?? null };
    case "noModel": return { phase: "noModel", message: e.message };
    case "failed": return { phase: "failed", message: e.message };
    case "cancelled": return { phase: "cancelled" };
  }
}

/** The one sentence while the browser has the page. */
export function waitingLine(v: Extract<SignInView, { phase: "waiting" }>): string {
  if (v.keyTitle) return "Paste your key below. It goes straight into this app's private sign-in store; LiOS-Surf never shows it again and never keeps a copy of its own.";
  if (v.device) return v.instructions ?? "Open the page that just opened and type the code it shows. This window will update by itself.";
  if (v.showPaste) return "Finish signing in in your browser, then copy the code it shows and paste it here.";
  return "Finish signing in in your browser. This window will update by itself.";
}

/** The paste box: hidden behind a small link unless the provider has no other way. */
export function pasteVisible(v: Extract<SignInView, { phase: "waiting" }>, linkClicked: boolean): boolean {
  return !v.device && v.pasteReady && (v.showPaste || linkClicked);
}

export function pasteLinkVisible(v: Extract<SignInView, { phase: "waiting" }>, linkClicked: boolean): boolean {
  return !v.device && v.pasteReady && !pasteVisible(v, linkClicked);
}

/** "Connected as someone@example.com", or the provider's name when the sign-in carries no account name. */
export function connectedLine(v: Extract<SignInView, { phase: "connected" }>): string {
  return v.account ? `Connected as ${v.account}` : `Connected to ${v.providerName}`;
}

/** The short line after a sign-in, wherever the person is in the window. */
export function connectedWords(e: Extract<SignInEvent, { state: "connected" }>): string {
  const who = e.account ? `Connected as ${e.account}` : `Connected to ${e.providerName}`;
  if (e.standing === "again") return `${who}, which was here already. To add another account, first sign out of this one in your browser.`;
  return [who, e.standing === "another" ? "Your other accounts stay" : e.model ? `Using ${e.model.name}` : null].filter(Boolean).join(". ") + ".";
}

export function modelLine(v: Extract<SignInView, { phase: "connected" }>): string | null {
  return v.modelName ? `Using ${v.modelName}` : null;
}

export function switchedLine(modelName: string): string {
  return `That model is not available on your account, so I switched to ${modelName}. Please send your message again.`;
}

/** A card's words: the sign-in button, or the tick and Disconnect. */
export function cardAction(connected: boolean, busy: boolean): { button: string; disabled: boolean } {
  return connected ? { button: "Disconnect", disabled: busy } : { button: "Sign in", disabled: busy };
}

/** A key is typed into a hidden box; a code copied from a browser is not secret. */
export function keyBoxType(v: Extract<SignInView, { phase: "waiting" }>): "password" | "text" {
  return v.keyTitle ? "password" : "text";
}

export function visibleCards<T extends { group: string }>(cards: T[], developer: boolean): { popular: T[]; more: T[]; key: T[] } {
  return {
    key: cards.filter((c) => c.group === "key"),
    popular: cards.filter((c) => c.group === "popular"),
    more: cards.filter((c) => c.group === "more" || (developer && c.group === "developer")),
  };
}
