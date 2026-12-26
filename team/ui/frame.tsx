// What stands above every screen of the team, in one place: someone asks for a new owner, and someone waits at the door.
import type { ReactNode } from "react";
import { ClaimNotice } from "./claim.tsx";
import { Button, Notice, useTeam } from "./parts.tsx";
import type { PeopleSource } from "./source.ts";

export const mayInvite = (source: PeopleSource): boolean => { const d = source.door(); return d !== "loading" && d.role !== "member" && source.waiting()?.kind !== "removed"; };
/** Who asks to come in, for someone who may let them in. */
export const asking = (source: PeopleSource): { id: string; name: string }[] => { const d = source.door(); return d !== "loading" && mayInvite(source) ? d.asking : []; };

/** onPeople: none on the People screen itself, where the door is. */
export function Frame({ source, onPeople, children }: { source: PeopleSource; onPeople?: () => void; children: ReactNode }) {
  useTeam(source); const at = asking(source);
  return <div className="frame"><ClaimNotice source={source} />
    {onPeople && at.length > 0 && <div className="above"><Notice title={at.length === 1 ? "Someone wants to come in" : `${at.length} people want to come in`} actions={<Button onClick={onPeople}>Check who it is</Button>}>{at.length === 1 && <>They call themselves “<bdi>{at[0]!.name}</bdi>”.</>}</Notice></div>}
    <div className="frame-main">{children}</div></div>;
}
