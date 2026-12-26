// "Someone asks to become the owner" (CONTRACT 5.5): above every screen, for every person, on every start, until it ends. It can't be closed.
import { Button, Notice, useAct, useTeam } from "./parts.tsx";
import type { PeopleSource } from "./source.ts";
import { names } from "./words.ts";

export function ClaimNotice({ source }: { source: PeopleSource }) {
  useTeam(source); const act = useAct(), claims = source.claims(), { back } = source.team(); if (!claims.length && !back) return null;
  const people = source.people(), me = source.me().id, day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "long" });
  return <div className="claims">{back && <Notice key={back.id} tone={back.owner ? undefined : "warn"} title={back.owner ? back.me ? "This team is yours now" : `${back.name} owns this team now` : back.me ? "You came back on another computer, with the rescue key" : `${back.name} is back on a new computer, with the rescue key`} actions={source.backRead && <Button disabled={act.busy} onClick={() => void act.run(async () => { await source.backRead!(back.id); })}>{back.me && !back.owner ? "Yes, that was me" : "Close"}</Button>}>
    {back.owner ? back.me ? "It was handed over to you. Your computer is the main computer: leave it on while others work, or choose another one under People. Keep your rescue key safe." : `It was handed over. ${back.name} invites and takes out people from now on.` : back.me ? "The computer you lost is locked out. If this was not you, somebody has your rescue key: use it yourself again at once, on a new computer." : `The computer that was lost is locked out. It is now ${back.name}'s new one that is the main computer. If you are not sure that it is ${back.name}, ask, by phone or face to face.`}</Notice>}{claims.map((c) => {
    const who = names(c.by, people, me), next = c.next === me ? "you" : names([c.next], people), owner = names([c.owner], people);
    if (c.given) return <Notice key={c.id} title={`${owner} ${c.owner === me ? "hand" : "hands"} the team over to ${next}`} actions={c.can_stop && <Button type="button" disabled={act.busy} onClick={() => void act.run(() => source.stopClaim(c.id))}>Stop this</Button>}>It is done as soon as the main computer is on.</Notice>;
    return <Notice key={c.id} tone="warn" title={`${who} ${c.by.length > 1 || c.by[0] === me ? "ask" : "asks"} to make ${next} the owner of this team`}
      actions={c.can_stop && <Button type="button" main disabled={act.busy} onClick={() => void act.run(() => source.stopClaim(c.id))}>Stop this</Button>}>
      {c.can_stop ? `You are the owner. If you don't stop it, ${next} can become the owner from ${day(c.earliest)} on, and you become a member.`
        : `Only ${owner} can stop this. It can take effect from ${day(c.earliest)} on. If you can reach ${owner}, tell them now, by phone or face to face.`} First shown here on {day(c.since)}.</Notice>;
  })}{act.error && <Notice tone="bad" title="It was not stopped">{act.error}</Notice>}</div>;
}
