import type { CommandChoice } from "./ipc";

/** The order OMP's terminal lists commands in for a bare "/". */
const FIRST = ["settings", "security", "setup", "vibe", "precise", "goal", "guided-goal", "model", "switch", "compact", "git", "skills"];

const rankIn = (name: string) => { const i = FIRST.indexOf(name); return i >= 0 ? i : 100; };
const subsequence = (needle: string, hay: string) => { let i = 0; for (const ch of hay) if (ch === needle[i]) i++; return i === needle.length; };

/** How well a command matches what was typed after the slash: 0 is best, null is no match. Fuzzy, like the terminal's menu. */
export function score(c: CommandChoice, q: string): number | null {
  if (!q) { const i = FIRST.indexOf(c.name); return i >= 0 ? i : 100; }
  const name = c.name.toLowerCase();
  if (name === q) return 0;
  if (name.startsWith(q)) return 1;
  if (c.aliases.some((a) => a.toLowerCase().startsWith(q))) return 2;
  if (name.split(/[-_:.]/).some((w) => w.startsWith(q))) return 3;
  if (name.includes(q)) return 4;
  if (q.length >= 2 && subsequence(q, name)) return 5;
  if (q.length >= 3 && (c.description ?? "").toLowerCase().includes(q)) return 6;
  return null;
}

/** How many command rows the "/" menu shows at once; the rest are one "keep typing" row. */
export const MENU_ROWS = 30;

/** Every skill is a command of this name space, e.g. `/skill:humanizer`. */
export const SKILL_SPACE = "skill:";
const isSkill = (c: CommandChoice) => c.name.startsWith(SKILL_SPACE);

/** 2: the very name, 1: its beginning, 0: neither. */
const startTier = (q: string, name: string) => (name === q ? 2 : name.startsWith(q) ? 1 : 0);
/** As `startTier`, and a later word of the skill's name counts as a beginning too (`last` finds `research-last30days`). */
const skillTier = (q: string, bare: string) => startTier(q, bare) || (bare.includes(`-${q}`) ? 1 : 0);

/** The best `limit` commands for what was typed after the slash, and how many more matched.
 *
 *  Skills follow the engine's own menu (pin 19.8.2, `autocomplete.ts`): until `skill:` is typed they are one row that opens the name space, and a skill shows by
 *  itself only when what was typed begins its name, or a word of it, better than it begins any command's name. One difference: on a bare "/" the
 *  engine puts that one row first; here it is the last row shown, so the commands come first. */
export function rankCommandsPage(commands: CommandChoice[], query: string, limit = MENU_ROWS): { items: CommandChoice[]; more: number } {
  const q = query.trim().toLowerCase();
  const inSpace = q.startsWith(SKILL_SPACE);
  const towardsSpace = !inSpace && SKILL_SPACE.startsWith(q);
  const hits: { c: CommandChoice; s: number }[] = [];
  if (inSpace) {
    const rest = q.slice(SKILL_SPACE.length);
    for (const c of commands) if (isSkill(c)) { const s = score({ ...c, name: c.name.slice(SKILL_SPACE.length) }, rest); if (s !== null) hits.push({ c, s }); }
  } else {
    let best = 0;
    for (const c of commands) {
      if (isSkill(c)) continue;
      const s = score(c, q);
      if (s !== null) hits.push({ c, s });
      best = Math.max(best, startTier(q, c.name.toLowerCase()), ...c.aliases.map((a) => startTier(q, a.toLowerCase())));
    }
    if (!towardsSpace) for (const c of commands) if (isSkill(c)) { const t = skillTier(q, c.name.slice(SKILL_SPACE.length).toLowerCase()); if (t > best) hits.push({ c, s: 2 - t }); }
  }
  // Skills that match equally well keep the engine's order.
  hits.sort((a, b) => a.s - b.s || (isSkill(a.c) && isSkill(b.c) ? 0 : rankIn(a.c.name) - rankIn(b.c.name) || a.c.name.length - b.c.name.length || a.c.name.localeCompare(b.c.name)));
  const items = hits.slice(0, limit).map((x) => x.c);
  const skills = towardsSpace ? commands.reduce((n, c) => n + (isSkill(c) ? 1 : 0), 0) : 0;
  if (skills > 0) {
    const row: CommandChoice = { name: SKILL_SPACE, description: `${skills} skill${skills === 1 ? "" : "s"}`, hint: null, aliases: [], source: "skill" };
    const at = q ? hits.filter((x) => x.s <= 1).length : hits.length;
    hits.push({ c: row, s: 1 });
    if (items.length === limit) items.pop();
    items.splice(Math.min(at, items.length), 0, row);
  }
  return { items, more: Math.max(0, hits.length - limit) };
}
