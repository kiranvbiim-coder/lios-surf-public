// Asking a busy storage: wait as long as it says, longer after each failure, and give up for now after a while. Nothing hangs on one slow file.
import { NameTaken, TryLater, type Clock } from "./types.ts";

/** This visit ends here; come back after `waitMs`. */
export class NotNow extends Error { override name = "NotNow"; constructor(readonly waitMs: number, readonly why: string, /** reading works, only putting something in does not */ readonly saving = false, readonly code = "") { super(`the shared folder does not answer: ${why}`); } }
export class TooSlow extends Error { override name = "TooSlow"; }

/** Google asks for 1 s, 2 s, 4 s ... up to 64 s, each with up to a second at random (developers.google.com/workspace/drive/api/guides/quotas#exponential-backoff). */
const LONGEST = 64_000, TRIES = 6;

export class Patience {
  #until = 0;
  constructor(readonly clock: Clock, readonly random: () => number, readonly mostWait: number) {}
  /**
   * All calls share one wait: when one is told to slow down, the others stop as well. A busy storage ends in NotNow. Any other error is
   * tried once more and then thrown: it may concern this one file only. `slow`: how long an answer may take.
   */
  async ask<T>(what: () => Promise<T>, slow: number): Promise<T> {
    for (let n = 0; ; n++) {
      for (let wait: number; (wait = this.#until - this.clock.now()) > 0; ) {
        if (wait > this.mostWait) throw new NotNow(wait, "busy");
        await this.clock.sleep(wait);
      }
      const off = new AbortController();
      try {
        return await Promise.race([what(), this.clock.sleep(slow, off.signal).then(() => { throw new TooSlow("no answer in time"); })]);
      } catch (e) {
        if (e instanceof NameTaken || e instanceof TooSlow) throw e;
        const pause = Math.min(LONGEST, 1000 * 2 ** n) + Math.floor(this.random() * 1000);
        if (e instanceof TryLater) {
          this.#until = Math.max(this.#until, this.clock.now() + Math.max(e.waitMs, pause));
          if (n + 1 >= TRIES) throw new NotNow(this.#until - this.clock.now(), "busy");
        } else { if (n > 0) throw e; await this.clock.sleep(pause); }
      } finally { off.abort(); }
    }
  }
}
