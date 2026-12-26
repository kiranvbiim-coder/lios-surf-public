/** Separates the plain sentence from the raw detail in an engine error (the host writes it; see `DETAIL_MARK` in the engine crate). */
export const DETAIL_MARK = "\u001e";

/** What the screen shows for a failed engine command: the plain sentence only; the raw detail follows it in Developer mode alone. */
export function problemText(message: string, dev: boolean): string {
  const at = message.indexOf(DETAIL_MARK);
  if (at < 0) return message;
  const plain = message.slice(0, at);
  return dev ? `${plain} (${message.slice(at + 1)})` : plain;
}
