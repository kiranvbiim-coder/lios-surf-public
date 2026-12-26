import { useBarPage } from "../newlook/barPage";
import { Suspense, lazy, useEffect, useSyncExternalStore } from "react";
import { orElse, quiet } from "../failed";
import { offerTeam } from "../together/offer";
import { hearInvites } from "./invite";
import type { AtWork } from "./TeamPart";
import { teamPartHere } from "./source";

/** Its screens are another file of the app: nobody without a team loads them. */
const TeamPart = lazy(() => import("./TeamPart").then((m) => ({ default: m.TeamPart })));
/** Asked when the window has long been drawn. */
const LATER_MS = 2000;

/** "no": this build has no team part, and nothing says there could be one. "off": this person is in no team. */
type Here = "no" | "off" | "on";
let at: { here: Here; open: boolean } = { here: "no", open: false };
const drawn = new Set<() => void>();
const set = (more: Partial<typeof at>) => { at = { ...at, ...more }; for (const draw of [...drawn]) draw(); };
const subscribe = (draw: () => void) => { drawn.add(draw); return () => { drawn.delete(draw); }; };
const ask = () => void teamPartHere().catch(orElse("no", "nothing of a team is offered then")).then((is) => set({ here: is === "on" || is === "off" ? is : "no" }));

export const openTeam = () => set({ open: true });
export const closeTeam = () => { if (at.open) set({ open: false }); };
offerTeam({ here: () => at.here === "on", watch: subscribe, openPlace: openTeam });
/** Whether this person is in a team, for the ways to it: the list's foot, "More tools" and the search. */
export const useTeamHere = (): Here => useSyncExternalStore(subscribe, () => at.here, () => at.here);

/** The place where the team's screens stand. */
export function TeamPlace({ work }: { work: AtWork | null }) {
  const open = useSyncExternalStore(subscribe, () => at.open, () => at.open);
  useBarPage(open ? "People" : null);
  useEffect(() => { const id = setTimeout(ask, LATER_MS); return () => clearTimeout(id); }, []);
  // A pressed invitation opens the team's place; its join screen has the text.
  useEffect(() => {
    let stop: (() => void) | undefined, gone = false;
    void hearInvites(openTeam).then((end) => { if (gone) end(); else stop = end; }, quiet("an invitation can still be pasted by hand"));
    return () => { gone = true; stop?.(); };
  }, []);
  // What is pressed in the title bar (a new chat, the files) is about the chats: the team makes room, or it would happen unseen.
  useEffect(() => {
    if (!open) return;
    const bar = (e: MouseEvent) => { if ((e.target as Element | null)?.closest?.(".titlebar button") && !(e.target as Element).closest(".window-buttons")) set({ open: false }); };
    document.addEventListener("click", bar, true);
    return () => document.removeEventListener("click", bar, true);
  }, [open]);
  return open ? <Suspense fallback={null}><TeamPart work={work} onClose={() => { set({ open: false }); ask(); }} /></Suspense> : null;
}
