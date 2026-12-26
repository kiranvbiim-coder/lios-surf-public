export const skillName = (command: string): string | null => (command.startsWith("skill:") ? command.slice(6) : null);

export const isSkillSwitchedOff = (ignored: unknown, name: string): boolean => Array.isArray(ignored) && ignored.includes(name);

/** The new value of the engine's `skills.ignoredSkills` after a switch; null puts the setting back to its default (nothing off). */
export function withSwitch(ignored: unknown, name: string, on: boolean): string[] | null {
  const list = Array.isArray(ignored) ? ignored.filter((x): x is string => typeof x === "string") : [];
  const next = on ? list.filter((x) => x !== name) : list.includes(name) ? list : [...list, name];
  return next.length ? next : null;
}
