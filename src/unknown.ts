/** Asks the host, and says so when it does not answer: unknown is never shown as a "no". Asks again every few seconds until it is known. Ends with the function it gives back. */
export function untilKnown<T>(ask: () => Promise<T>, known: (v: T) => void, unknown: () => void, every = 3000): () => void {
  let over = false, again: ReturnType<typeof setTimeout> | undefined;
  const once = () => void ask().then((v) => { if (!over) known(v); }, () => { if (over) return; unknown(); again = setTimeout(once, every); });
  once();
  return () => { over = true; clearTimeout(again); };
}
