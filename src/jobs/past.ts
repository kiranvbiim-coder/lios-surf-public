// "Ask my past work": the person says in their own words what they remember, and the chats that have the most of those words come first.
import { type GlobalHit, searchAllSessions } from "../ipc";
import { askedFor } from "../shell/searchLogic";

export async function askPast(question: string): Promise<GlobalHit[]> {
  const whole = question.trim(), words = [...new Set(askedFor(whole).filter((w) => w.length > 2))].slice(0, 6);
  if (whole.length < 2) return [];
  const asked = [...new Set([whole.toLowerCase(), ...words])];
  const found = new Map<string, { hit: GlobalHit; score: number }>();
  const answers = await Promise.all(asked.map((word) => searchAllSessions(word)));
  answers.forEach((hits, n) => {
    for (const hit of hits) {
      const key = `${hit.projectId} ${hit.id}`, was = found.get(key);
      // The very words as typed weigh more than any one of them; their piece of text is the one shown.
      const worth = n === 0 && asked[0].includes(" ") ? asked.length : 1;
      if (was) was.score += worth; else found.set(key, { hit, score: worth });
    }
  });
  return [...found.values()].sort((a, b) => b.score - a.score || b.hit.modified - a.hit.modified).slice(0, 30).map((f) => f.hit);
}
