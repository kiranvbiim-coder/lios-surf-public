// Who can see something: the line under every title, and pressed, the names at the right.
import { useState, type ReactNode } from "react";
import { Icon } from "./kit/icons.tsx";
import { SEARCH_FROM } from "./kit/Select.tsx";
import { Face, Pane } from "./parts.tsx";
import type { Person, PersonId } from "./source.ts";
import { names } from "./words.ts";

export function SeenLine({ open, onOpen, children }: { open: boolean; onOpen: () => void; children: string }) { return <button type="button" className="seen" aria-expanded={open} onClick={onOpen}><span>{children}</span><Icon name="chevronRight" size={12} /></button>; }

export function Readers({ ids, people, me, says, onClose, children }: { ids: readonly PersonId[]; people: readonly Person[]; me: PersonId; says: string; onClose: () => void; children?: ReactNode }) {
  const [find, setFind] = useState(""), q = find.trim().toLocaleLowerCase(), list = ids.map((id) => ({ id, p: people.find((x) => x.id === id), name: names([id], people) })).filter((x) => x.name.toLocaleLowerCase().includes(q));
  return <Pane title="Who can see this" onClose={onClose}>
    <p className="mut">{says}</p>
    {ids.length >= SEARCH_FROM && <input className="t-input" value={find} aria-label="Find a person" placeholder="Find a person" onChange={(e) => setFind(e.target.value)} />}
    <ul className="names">{list.map(({ id, p, name }) => <li key={id}><Face person={p} size="s" /><bdi title={name}>{name}</bdi>{id === me && <span> (you)</span>}<span className="mut tiny">{p?.removed ? "no longer in the team" : p?.here ? "here" : "away"}</span></li>)}</ul>{!list.length && <p className="mut" role="status">Nobody by that name.</p>}
    {children}
  </Pane>;
}
