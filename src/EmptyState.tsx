import type { ModuleName } from "./steps";

/** Up to four example requests, taken only from the installed, switched-on Suites' own manifests. */
export function exampleCards(modules: ModuleName[], limit = 4): { suite: string; text: string }[] {
  const out: { suite: string; text: string }[] = [];
  const seen = new Set<string>();
  // Round-robin over the Suites so one Suite does not fill all four cards.
  const lists = modules.map((m) => ({ suite: m.name, items: [...(m.examples ?? []), ...Object.values(m.tools ?? {}).flatMap((t) => t.examples ?? [])] }));
  for (let i = 0; out.length < limit; i++) {
    let any = false;
    for (const l of lists) {
      const text = l.items[i];
      if (text === undefined) continue;
      any = true;
      if (!seen.has(text) && out.length < limit) { seen.add(text); out.push({ suite: l.suite, text }); }
    }
    if (!any) break;
  }
  return out;
}

/** What the empty screen offers: cards only from Suites that are installed and switched on; none installed means one invitation. */
export function emptyView(all: ModuleName[], loaded: boolean): { cards: { suite: string; text: string }[]; addSuite: boolean } {
  const installed = all.filter((m) => m.enabled !== false);
  return { cards: exampleCards(installed), addSuite: loaded && installed.length === 0 };
}

export function greeting(hour = new Date().getHours()): string {
  return hour < 4 || hour >= 18 ? "Good evening." : hour < 12 ? "Good morning." : "Good afternoon.";
}
