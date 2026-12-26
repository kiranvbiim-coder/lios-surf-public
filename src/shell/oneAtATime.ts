/** For a question that is asked again and again while something moves (the window's size): only one is on its way at a time, so an old answer can never come
 *  after a newer one, and whatever happens meanwhile is asked once more when it has come. `after` milliseconds after the last call it is asked a last time:
 *  the system says "full screen" only when its own animation is over. */
export function oneAtATime<T>(ask: () => Promise<T>, got: (answer: T) => void, { gap = 16, after = 0 } = {}): () => void {
  let going = false, again = false;
  let last: ReturnType<typeof setTimeout> | undefined;
  const go = async () => {
    going = true;
    do {
      again = false;
      try { got(await ask()); } catch { /* no answer: what was known stays */ }
      if (again) await new Promise((r) => setTimeout(r, gap));
    } while (again);
    going = false;
  };
  const now = () => { if (going) again = true; else void go(); };
  return () => {
    now();
    if (after) { clearTimeout(last); last = setTimeout(now, after); }
  };
}
