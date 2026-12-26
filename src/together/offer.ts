// The one connection to the team's host, shared by the team's place and by whatever offers Share; and what Share learns of the team (share/together.ts).
// Nothing is opened until one of the two needs it. Once opened for a person who has a team it stays open, so neither closes it under the other.
import { quiet } from "../failed";
import { offerTogether, type Together } from "../share/together";
import { host, Teams, type Host } from "../teampart/source";

interface Line { teams: Teams; open: boolean; online: () => void }
const lines = new WeakMap<Host, Line>();
function line(to: Host): Line {
  let made = lines.get(to);
  if (!made) { const teams = new Teams(to); lines.set(to, (made = { teams, open: false, online: () => teams.tellOnline() })); }
  return made;
}
export const sharedTeams = (to: Host): Teams => line(to).teams;

export function connect(to: Host): void {
  const l = line(to);
  if (l.open) return;
  l.open = true;
  window.addEventListener("online", l.online); window.addEventListener("offline", l.online);
  void to.open(l.teams.hear).catch((e: unknown) => { l.open = false; l.teams.hear({ t: "trouble", text: String(e) }); });
}

let isHere: () => boolean = () => false;

/** The team's place is left. Somebody with no team leaves nothing running behind it. */
export function leftPlace(to: Host): void {
  const l = line(to);
  if (!l.open || isHere() || l.teams.list().length) return;
  l.open = false;
  window.removeEventListener("online", l.online); window.removeEventListener("offline", l.online);
  l.teams.hear({ t: "state", at: "off", says: null, teams: [] });
  void to.close().catch(quiet("the page is closed all the same"));
}

/** Where the team's place is to stand when it is opened from outside. */
export interface Aim { team: string; tab: "messages" | "documents" | "tasks" | "people"; document?: string; inviting?: true }
let aim: Aim | null = null;
const aimed = new Set<() => void>();
const setAim = (next: Aim | null) => { aim = next; for (const draw of [...aimed]) draw(); };
export const subscribeAim = (draw: () => void) => { aimed.add(draw); return () => { aimed.delete(draw); }; };
export const waitingAim = () => aim;
export const aimTaken = () => setAim(null);

let goTo: (tab: Aim["tab"], document?: string) => void = () => {};
/** The team's place, opened at a part of it (the AI's way, src/together/screen.ts). */
export const openTeamAt = (tab: Aim["tab"], document?: string): void => goTo(tab, document);

/** `here`: this person is in a team; `watch` says when that may have changed; `openPlace` shows the team's place. */
export function offerTeam({ here, watch, openPlace }: { here: () => boolean; watch: (draw: () => void) => () => void; openPlace: () => void }): void {
  isHere = here;
  const go = (next: Aim) => { setAim(next); openPlace(); };
  goTo = (tab, document) => {
    const team = sharedTeams(host).shown ?? sharedTeams(host).list().find((t) => t.error === undefined)?.id;
    if (team) go({ team, tab, ...(document ? { document } : {}) });
  };
  const now = (): Together | null => {
    if (!here()) return null;
    const teams = sharedTeams(host), open = teams.list().filter((t) => t.error === undefined);
    const team = (open.find((t) => t.id === teams.shown) ?? open[0])?.id; // the one shown last; before any was shown, the one the place would show
    if (team === undefined) return null;
    const source = teams.source(team), waiting = source.waiting(), door = source.door();
    if (waiting?.kind === "removed") return null;
    return {
      source, docs: source.docs!,
      // Everybody but the founder is in only by the three numbers (CONTRACT 5.3: the one way to `member_add`). Not proven, so not said: a computer
      // nobody has confirmed, an owner just back by the rescue key, a team where it is not settled who the owner is, and computers not yet told.
      checked: (person) => {
        const computers = source.computers()[person], { disputed, back } = source.team();
        return !disputed && back?.id !== person && !!computers?.length && computers.every((c) => c.confirmed);
      },
      show: (id) => go({ team, tab: "documents", document: id }),
      ...(door !== "loading" && door.role !== "member" ? { invite: () => go({ team, tab: "people", inviting: true }) } : {}),
    };
  };
  offerTogether(now, (draw) => {
    let stopNews: (() => void) | undefined;
    const look = () => {
      if (here() && !stopNews) { connect(host); stopNews = sharedTeams(host).subscribe(draw); }
      draw();
    };
    const stop = watch(look);
    look();
    return () => { stop(); stopNews?.(); };
  });
}
