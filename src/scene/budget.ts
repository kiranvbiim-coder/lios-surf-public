/** Is the scene itself too heavy for this computer? Judged by its own cost alone, never by late pictures: the page may be busy with something else.
 *  Now and then one picture is timed until the GPU has finished it; when that was over the budget, every picture is, until it is clear. */
export const BUDGET = 10, TIMES = 10, WITHIN = 2000, QUIET = 20_000;
export class Budget {
  /** 0: as fine as it can be. 1: coarser. 2: no movement of the scene. */
  step = 0;
  private over: number[] = []; private since = 0; private wait = QUIET; private count = 0;
  /** Shall this picture be timed? */
  get asks(): boolean { return this.over.length > 0 || this.count++ % 30 === 0; }
  /** What it cost, and when. True when the step has changed. */
  cost(ms: number, now: number): boolean {
    this.over = this.over.filter((at) => now - at < WITHIN);
    if (ms > BUDGET) { this.over.push(now); this.since = now; }
    if (this.over.length < TIMES || this.step === 2) return false;
    // It had been tried again and was too much again: wait twice as long before the next try.
    if (this.tried) this.wait = Math.min(this.wait * 2, 600_000);
    this.step++; this.over = []; this.since = now; return true;
  }
  private tried = false;
  /** Before something begins to move: after a quiet time the finer step is tried once more. True when the step has changed. */
  again(now: number): boolean {
    if (!this.step || now - this.since < this.wait) return false;
    this.step--; this.tried = true; this.over = []; this.since = now; return true;
  }
}
