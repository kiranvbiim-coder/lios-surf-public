// Is the PROGRAM at the other end still there? The link notices when a computer or its network goes silent; it can't notice that the team program hangs while
// the link program beside it goes on. So whoever says nothing for a while is asked, and a line that gives no answer is cut. Anything heard is a sign of life.

/** Said nothing for so long: asked. */
export const SILENT_MS = 15_000;
/** No answer for so long: cut. Must be longer than a healthy program is ever busy without a pause: 2.2 s at most, measured with 8,000 and 20,000 old messages (docs/proof/hang.txt). */
export const ANSWER_MS = 10_000;
/** The clock moves at most this far from one look to the next: while this computer itself was busy or asleep, nobody else was silent. */
const STEP_MS = 2000;

interface State { last: number; asked: number | null; /** has answered a question on this line before */ answers: boolean; spoke: boolean; /** asked once at the beginning: who answers then knows the question */ tried: boolean }
export class Alive<L extends object> {
  readonly #lines = new WeakMap<L, State>(); #own = 0; #seen: number; /** the longest that an answer took, for measurements */ longest = 0;
  constructor(private o: { ask(l: L): void; /** `quiet`: ms since it was last heard */ cut(l: L, quiet: number): void; /** ms more before asking: the two ends of a line should not ask at the same moment */ later?(l: L): number }, private clock: () => number = () => performance.now(), private silent = SILENT_MS, private answer = ANSWER_MS) { this.#seen = clock(); }
  #time(): number { const now = this.clock(); this.#own += Math.min(now - this.#seen, STEP_MS); this.#seen = now; return this.#own; }
  #of(l: L): State { let s = this.#lines.get(l); if (!s) this.#lines.set(l, (s = { last: this.#time(), asked: null, answers: false, spoke: false, tried: false })); return s; }
  /** Something came. `answer`: it was the answer to a question of ours. True: its first word on this line. */
  heard(l: L, answer = false): boolean {
    const s = this.#of(l), first = !s.spoke; s.last = this.#time(); s.spoke = true; if (answer) s.answers = true;
    if (s.asked !== null) { this.longest = Math.max(this.longest, s.last - s.asked); s.asked = null; } return first;
  }
  /** A line that has not said a word yet proves only that a link program is there. */
  spoke(l: L): boolean { return this.#of(l).spoke; }
  /** Once a second, with the lines to computers of the team. */
  beat(lines: readonly L[]): void {
    const now = this.#time();
    for (const l of lines) {
      const s = this.#of(l); if (!s.spoke) continue; // nobody counts it as here, and when it wakes up it goes on with this line
      if (s.asked === null) { if (!s.tried || now - s.last >= this.silent + (this.o.later?.(l) ?? 0)) { s.tried = true; s.asked = now; this.o.ask(l); } }
      else if (now - s.asked >= this.answer) { if (s.answers) this.o.cut(l, now - s.last); else { s.asked = null; s.last = now; } } // one that has never answered may not know the question
    }
  }
}
