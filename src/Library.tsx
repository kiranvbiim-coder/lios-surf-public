import { useCallback, useEffect, useRef, useState } from "react";
import { brand } from "./brand";
import { Badge, Button, Field, Notice, State, Switch } from "./kit/parts";
import { Asks } from "./pageParts";
import {
  BADGE_TEXT, BRINGS_SCRIPTS, CAN_CHANGE_FILES, COVERED_TEXT, type Found, type LibraryData, type LibraryItem, type OtherApps, NEXT_CHAT, NOTHING_FOUND, OFF, PACKS_NOTE, PACK_OFF, PACK_OFF_HINT, type PackRow, USED_WHEN_NEEDED, WAITING_TEXT,
  addOutside, allowCard, allowOutside, forgetLearned, forgetQuestion, learnedLine, listOtherApps, loadLibrary, otherAppsText, outsideIntro, packLine, removeOutside, searchOutside, sections, switchItem, switchLabel, switchPack, switchState, topLine,
} from "./libraryLogic";

/** A question the person has been asked and has not answered yet. */
export type Asking = { what: "allow" | "remove" | "forget"; name: string } | null;

function Row({ item, busy, asking, packOff, onSwitch, onAsk }: { item: LibraryItem; busy: boolean; asking: Asking; packOff: boolean; onSwitch: (i: LibraryItem) => void; onAsk: (a: Asking) => void }) {
  const cannot = busy || item.covered || item.waiting;
  return (
    <li className={`lib-row${item.covered ? " covered" : ""}`} data-testid="library-row">
      <Switch label={switchLabel(item)} on={item.on} disabled={cannot} onChange={() => onSwitch(item)} />
      <div className="p-main">
        <p className="p-name">
          <strong>{item.name}</strong>
          <Badge>{BADGE_TEXT[item.badge]}</Badge>
          {packOff && <span title={PACK_OFF_HINT}><Badge>{PACK_OFF}</Badge></span>}
          {item.kind === "agent" && item.canChangeFiles && <Badge kind="warning">{CAN_CHANGE_FILES}</Badge>}
          {item.badge === "checked" && item.hasScripts && <Badge kind="warning">{BRINGS_SCRIPTS}</Badge>}
        </p>
        <p className="lib-desc" title={brand(item.description)}>{item.covered ? COVERED_TEXT : item.waiting ? WAITING_TEXT : brand(item.description)}</p>
        {item.badge === "checked" && item.origin && <p className="lib-desc">{brand(item.origin)}</p>}
      </div>
      <span className="k-actions">
        {item.pack !== null && !item.covered && <span className="k-says">{item.on ? USED_WHEN_NEEDED : OFF}</span>}
        {item.waiting && <Button dense disabled={busy || asking !== null} onClick={() => onAsk({ what: "allow", name: item.name })}>Review</Button>}
        {item.badge === "outside" && !item.waiting && !item.missing && item.origin && <Button quiet dense disabled={busy || asking !== null} onClick={() => onAsk({ what: "remove", name: item.name })}>Remove</Button>}
      </span>
    </li>
  );
}

/** The skills other apps left on this computer: what listing them costs and the choice. */
function FromOtherApps({ apps, busy, onList }: { apps: OtherApps; busy: boolean; onList: (list: boolean, source?: string) => void }) {
  return (
    <section className="p-asks" aria-label="Skills from your other apps" data-testid="library-other-apps">
      {otherAppsText(apps).map((t) => <p key={t}>{t}</p>)}
      {apps.sources?.map((s) => (
        <div className="k-actions" key={s.id}>
          <Switch label={`The AI may find skills of ${s.name}`} on={s.listed > 0} disabled={busy} onChange={() => onList(s.listed === 0, s.id)} />
          <span>{s.name}: {s.count.toLocaleString("en-US")}</span>
        </div>
      ))}
      <div className="k-actions">
        {apps.listed > 0 && <Button disabled={busy} onClick={() => onList(false)}>Only when I ask for one</Button>}
        {apps.listed < apps.count && <Button disabled={busy} onClick={() => onList(true)}>List them to the AI</Button>}
      </div>
    </section>
  );
}

/** One pack: its switch, what is in it, and (opened) every item with its own switch. */
function Pack({ pack, items, open, busy, asking, onPack, onOpen, onSwitch, onAsk }: {
  pack: PackRow;
  items: LibraryItem[];
  open: boolean;
  busy: boolean;
  asking: Asking;
  onPack: (p: PackRow) => void;
  onOpen: (id: string | null) => void;
  onSwitch: (i: LibraryItem) => void;
  onAsk: (a: Asking) => void;
}) {
  const mine = items.filter((i) => i.pack === pack.id).sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name));
  return (
    <li data-testid="library-pack" id={`pack-${pack.id}`}>
      <div className="lib-row">
        <Switch label={`${pack.title} pack is ${(pack.on ? USED_WHEN_NEEDED : OFF).toLowerCase()}`} on={pack.on} disabled={busy} onChange={() => onPack(pack)} />
        <div className="p-main"><p className="p-name"><strong>{pack.title}</strong></p><p className="lib-desc">{packLine(pack, items)}</p></div>
        <span className="k-actions"><Button quiet dense aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} what is in ${pack.title}`} onClick={() => onOpen(open ? null : pack.id)}>{open ? "Hide" : "Show"}</Button></span>
      </div>
      {open && (
        <ul className="p-list inner">
          {mine.map((i) => <Row key={`${i.kind}:${i.name}`} item={i} busy={busy} asking={asking} packOff={false} onSwitch={onSwitch} onAsk={onAsk} />)}
        </ul>
      )}
    </li>
  );
}

/** The screen's contents for one set of data. Everything it needs comes in as props, so what it says can be read without a running app. */
export function LibraryList({ data, query, open, asking, busy, notice, problem, onQuery, onOpen, onPack, onSwitch, onAsk, onAnswer, onAdd, onOwnHelpers, onList, onAgain }: {
  data: LibraryData | null;
  query: string;
  /** The pack whose items are shown, if any. */
  open: string | null;
  asking: Asking;
  busy: boolean;
  notice: string | null;
  problem: string | null;
  onQuery: (q: string) => void;
  onOpen: (id: string | null) => void;
  onPack: (p: PackRow) => void;
  onSwitch: (i: LibraryItem) => void;
  onAsk: (a: Asking) => void;
  /** Yes or no to the open question. */
  onAnswer: (yes: boolean) => void;
  onAdd: () => void;
  onOwnHelpers?: () => void;
  onList: (list: boolean, source?: string) => void;
  /** The list could not be read: ask for it once more. */
  onAgain?: () => void;
}) {
  const line = data ? topLine(data) : null;
  const waiting = data && asking?.what === "allow" ? data.items.find((i) => i.kind === "skill" && i.name === asking.name && i.waiting) : undefined;
  const learned = data ? data.learned.filter((l) => !query.trim() || l.name.toLowerCase().includes(query.trim().toLowerCase()) || l.description.toLowerCase().includes(query.trim().toLowerCase())) : [];
  const packsOff = new Set(data?.packs.filter((p) => !p.on).map((p) => p.id));
  // Pack items are listed under their pack; a search looks through everything.
  const listed = data ? (query.trim() ? data.items : data.items.filter((i) => !i.pack)) : [];
  const packs = useRef<HTMLElement>(null);
  return (
    <div className="library k-stack" data-testid="library">
      {data === null && !problem && <State kind="loading" title="Looking at what the assistant can use…" />}
      {line && <p className="k-says" data-testid="library-line">{line}</p>}
      <div className="p-find">
        <Field type="search" label="Search the library" labelHidden aria-label="Search the library" placeholder="Search agents and skills" value={query} onChange={onQuery} />
        <Button disabled={busy} onClick={onAdd}>Add from outside…</Button>
        {onOwnHelpers && <Button onClick={onOwnHelpers}>Your own helpers…</Button>}
      </div>
      {notice && <Notice>{notice}</Notice>}
      {problem && <Notice kind="error" actions={data === null && onAgain && <Button dense onClick={onAgain}>Try again</Button>}>{brand(problem)}</Notice>}
      {waiting && (
        <Asks role="alert" data-testid="library-allow-card" answers={<>
          <Button main disabled={busy} onClick={() => onAnswer(true)}>Allow it</Button>
          <Button disabled={busy} onClick={() => onAnswer(false)}>Not now</Button>
          <Button quiet disabled={busy} onClick={() => onAsk({ what: "remove", name: waiting.name })}>Remove it</Button>
        </>}>{allowCard(waiting).map((t) => <p key={t}>{brand(t)}</p>)}</Asks>
      )}
      {asking?.what === "remove" && (
        <Asks role="alert" data-testid="library-remove-card" answers={<><Button danger disabled={busy} onClick={() => onAnswer(true)}>Remove it</Button><Button quiet disabled={busy} onClick={() => onAnswer(false)}>Keep it</Button></>}>
          <p>Remove {asking.name}? It is taken off this computer. You can add it again from outside.</p>
        </Asks>
      )}
      {data?.otherApps && !query.trim() && <FromOtherApps apps={data.otherApps} busy={busy} onList={onList} />}
      {data && data.packs.length > 0 && !query.trim() && (
        <section ref={packs} aria-label="Packs">
          <h3>Packs <span className="k-says">{data.packs.length}</span></h3>
          <p className="k-says">{PACKS_NOTE}</p>
          <ul className="p-list">
            {data.packs.map((p) => <Pack key={p.id} pack={p} items={data.items} open={open === p.id} busy={busy} asking={asking} onPack={onPack} onOpen={onOpen} onSwitch={onSwitch} onAsk={onAsk} />)}
          </ul>
        </section>
      )}
      {data && sections(listed, query).filter((s) => s.count > 0).map((s) => (
        <section key={s.key} aria-label={s.heading}>
          <h3>{s.heading} <span className="k-says">{s.count}</span></h3>
          {s.domains.map((d) => (
            <div key={d.domain}>
              <h4>{d.domain}</h4>
              <ul className="p-list">
                {d.items.map((i) => <Row key={`${i.kind}:${i.badge}:${i.name}`} item={i} busy={busy} asking={asking} packOff={i.pack !== null && packsOff.has(i.pack)} onSwitch={onSwitch} onAsk={onAsk} />)}
              </ul>
            </div>
          ))}
        </section>
      ))}
      {data && sections(listed, query).every((s) => s.count === 0) && learned.length === 0 && <State kind="empty" title={NOTHING_FOUND} />}
      {data && learned.length > 0 && (
        <section aria-label="Learned by the assistant">
          <h3>Learned by the assistant <span className="k-says">{learned.length}</span></h3>
          <ul className="p-list">
            {learned.map((l) => (
              <li key={l.name} data-testid="library-learned">
                <div className="lib-row">
                  <div className="p-main"><p className="p-name"><strong>{l.name}</strong></p>
                    <p className="lib-desc" title={brand(l.description)}>{brand(l.description)}</p>
                    <p className="lib-desc">{brand(learnedLine(l))}</p></div>
                  <span className="k-actions"><Button dense disabled={busy || asking !== null} onClick={() => onAsk({ what: "forget", name: l.name })}>Forget</Button></span>
                </div>
                {asking?.what === "forget" && asking.name === l.name && (
                  <Asks role="alert" data-testid="library-forget-card" answers={<><Button danger disabled={busy} onClick={() => onAnswer(true)}>Forget it</Button><Button quiet disabled={busy} onClick={() => onAnswer(false)}>Keep it</Button></>}>
                    <p>{forgetQuestion(l.name)}</p>
                  </Asks>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

/** The sheet that adds a skill from outside. Looking uses the internet; nothing is added until a result is chosen, and what is added stays hidden until allowed. */
export function AddOutside({ from, words, found, busy, problem, onWords, onSearch, onAdd, onClose }: {
  from: string;
  words: string;
  found: Found[] | null;
  busy: boolean;
  problem: string | null;
  onWords: (w: string) => void;
  onSearch: () => void;
  onAdd: (spec: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="library k-stack" data-testid="library-add">
      <p className="k-lead">{brand(outsideIntro(from))}</p>
      <form className="p-find" onSubmit={(e) => { e.preventDefault(); onSearch(); }}>
        <Field type="search" label="Look for a skill" labelHidden aria-label="Look for a skill" placeholder="A word to look for, or a name like @name/skill" value={words} onChange={onWords} autoFocus />
        <Button type="submit" ink disabled={busy || !words.trim()}>{busy ? "Looking…" : "Look"}</Button>
        <Button quiet onClick={onClose}>Back</Button>
      </form>
      {problem && <Notice kind="error">{brand(problem)}</Notice>}
      {found !== null && found.length === 0 && <State kind="empty" title="Nothing found." />}
      {found?.map((f) => (
        <div key={f.spec} className="lib-row" data-testid="library-found">
          <div className="p-main"><p className="p-name"><strong>{f.spec}</strong></p><p className="lib-desc">{brand(f.description)}</p></div>
          <Button dense disabled={busy} onClick={() => onAdd(f.spec)}>Add</Button>
        </div>
      ))}
    </div>
  );
}

/** The Library: what the assistant can use, who put it there, switches, what it learned by itself, and adding skills from outside. */
export function LibraryScreen({ projectId, onOwnHelpers }: { projectId: string | null; onOwnHelpers?: () => void }) {
  const [data, setData] = useState<LibraryData | null>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [words, setWords] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const reload = useCallback(() => loadLibrary(projectId).then(setData, (e) => setProblem(String(e))), [projectId]);
  useEffect(() => { void reload(); }, [reload]);

  /** Runs one change, then shows the list again. */
  const change = async (work: () => Promise<unknown>, done: string | null) => {
    setBusy(true); setProblem(null); setNotice(null);
    try { await work(); setNotice(done); await reload(); } catch (e) { setProblem(String(e)); } finally { setBusy(false); setAsking(null); }
  };
  const onSwitch = (i: LibraryItem) => void change(() => switchItem(i.kind, i.name, !i.on), `${i.name} is now ${switchState({ ...i, on: !i.on })}. ${NEXT_CHAT}`);
  const onPack = (p: PackRow) => void change(() => switchPack(p.id, !p.on), `${p.title} is now ${(p.on ? OFF : USED_WHEN_NEEDED).toLowerCase()}. ${NEXT_CHAT}`);
  const onAnswer = (yes: boolean) => {
    const a = asking;
    if (!a || !yes) { setAsking(null); return; }
    if (a.what === "forget") void change(() => forgetLearned(a.name), `The assistant forgot ${a.name}.`);
    else if (a.what === "allow") void change(() => allowOutside(a.name), `${a.name} is allowed. ${NEXT_CHAT}`);
    else void change(() => removeOutside(a.name), `${a.name} was removed.`);
  };
  const look = async () => {
    setBusy(true); setProblem(null); setFound(null);
    try { setFound(await searchOutside(words)); } catch (e) { setProblem(String(e)); } finally { setBusy(false); }
  };
  const add = async (spec: string) => {
    setBusy(true); setProblem(null);
    try {
      await addOutside(spec);
      setAdding(false); setFound(null);
      setNotice(`${spec} was added. It is switched off and hidden from the assistant. Review it below and allow it when you are ready.`);
      await reload();
    } catch (e) { setProblem(String(e)); } finally { setBusy(false); }
  };
  if (adding) return <AddOutside from={data?.outsideFrom ?? "the skills website"} words={words} found={found} busy={busy} problem={problem} onWords={setWords} onSearch={() => void look()} onAdd={(s) => void add(s)} onClose={() => { setAdding(false); setProblem(null); }} />;
  return <LibraryList onOwnHelpers={onOwnHelpers} data={data} query={query} open={open} asking={asking} busy={busy} notice={notice} problem={problem} onQuery={setQuery} onOpen={setOpen} onPack={onPack} onSwitch={onSwitch} onAsk={setAsking} onList={(list, source) => void change(() => listOtherApps(list, source), list ? `These skills are listed to the AI again. ${NEXT_CHAT}` : `These skills now wait until you ask for one. ${NEXT_CHAT}`)} onAnswer={onAnswer} onAdd={() => { setProblem(null); setAdding(true); }} onAgain={() => { setProblem(null); void reload(); }} />;
}
