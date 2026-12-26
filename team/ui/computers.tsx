// The computers of one person. They have no names and no dates: nothing says either in a way that can be trusted.
import { useState } from "react";
import { Tick } from "./kit/parts.tsx";
import { Ask, Badge, Button, Notice, useAct } from "./parts.tsx";
import type { ComputerView, PeopleSource, Person } from "./source.ts";
import { names } from "./words.ts";

export function Computers({ source, person, mine }: { source: PeopleSource; person: Person; mine: boolean }) {
  const list = source.computers()[person.id] ?? [];
  return <section className="pane-part" aria-label="Computers"><h3>Computers</h3>{list.length ? <ul className="plain">{list.map((c) => <Computer key={c.id} source={source} person={person} mine={mine} c={c} />)}</ul> : <p className="mut">No computer in the team.</p>}</section>;
}

function Computer({ source, person, mine, c }: { source: PeopleSource; person: Person; mine: boolean; c: ComputerView }) {
  const act = useAct(), [ask, setAsk] = useState<"confirm" | "remove" | "main" | null>(null), others = c.let_in ?? [], [also, setAlso] = useState<string[]>([]), whose = mine ? "yours" : `${person.name}'s`;
  return <li className="computer">
    <p className="computer-is"><b>{c.confirmed ? "Computer, confirmed" : "New computer, not confirmed"}</b>{c.this_one && <Badge>This computer</Badge>}{c.main && <Badge>Main computer</Badge>}{c.here ? <Badge here>On now</Badge> : <span className="mut tiny">Off</span>}</p>
    {!c.confirmed && <p className="mut">What is written there is marked, and it can't change or delete anything.{!c.can_confirm && ` Only ${mine ? "you, on another computer of yours," : person.name} or the owner can confirm it.`}</p>}
    {ask === "main" ? <Ask question={mine ? c.this_one ? "Make this computer the main computer?" : "Make this other computer of yours the main computer?" : `Make this computer of ${person.name}'s the main computer?`} no="Leave it as it is" yes="Make it the main computer" busy={act.busy} onNo={() => setAsk(null)} onYes={() => void act.run(() => source.nameMain!(c.id)).then((ok) => ok && setAsk(null))}>
        <ul className="mut"><li>It gives everything your team writes its place in the common order, so it should be on while others work. While it is off, everybody can go on writing, and what they write waits for its place.</li><li>Every word is kept. The newest ones may stand in another order.</li><li>It can't read private conversations that {mine ? "you are" : `${person.name} is`} not part of, but it sees that something is written there.</li><li>If the present main computer is off, what only that one has comes when it is on again.</li></ul></Ask>
      : ask === "confirm" ? <Ask question={`Is this really a computer of ${whose}? ${mine ? "Say yes only if you set it up yourself." : "Ask them, by phone or face to face."} A wrong yes lets a stranger read what ${mine ? "you" : person.name} can read.`} no="Not now" yes={mine ? "Yes, it is mine" : `Yes, it is ${person.name}'s`} busy={act.busy} onNo={() => setAsk(null)} onYes={() => void act.run(() => source.confirmComputer(c.id)).then((ok) => ok && setAsk(null))} />
      : ask === "remove" ? <Ask question={`Remove this computer of ${whose}? It gets nothing new from now on. What is already on it stays there. ${mine ? "You stay" : `${person.name} stays`} in the team.`} no="Keep it" yes="Remove the computer" busy={act.busy} onNo={() => setAsk(null)} onYes={() => void act.run(() => source.removeComputer(c.id, also)).then((ok) => ok && setAsk(null))}>
        {others.length > 0 && <div className="also"><p>This computer also let in:</p>{others.map((o) => <div key={o.id}><p>a computer for {names([o.person], source.people())}, {o.confirmed ? "confirmed" : "not confirmed"}</p><Tick on={also.includes(o.id)} onChange={(on) => setAlso(on ? [...also, o.id] : also.filter((x) => x !== o.id))}>Remove it too</Tick></div>)}</div>}
      </Ask>
      : (c.can_confirm || c.can_remove || c.can_main === true) && <div className="t-row">{c.can_confirm && <Button dense onClick={() => setAsk("confirm")}>Confirm</Button>}{c.can_remove && <Button quiet dense onClick={() => { setAlso(others.filter((o) => !o.confirmed).map((o) => o.id)); setAsk("remove"); }}>Remove</Button>}{c.can_main === true && source.nameMain && <Button quiet dense onClick={() => setAsk("main")}>Make it the main computer</Button>}</div>}
    {c.can_main === "off" && source.nameMain && <p className="mut tiny">It can become the main computer when it is on.</p>}
    {act.error && <Notice tone="bad" title={ask === "main" ? "The main computer is the same as before" : ask === "confirm" ? "It was not confirmed" : "It was not removed"}>{act.error}</Notice>}
  </li>;
}
