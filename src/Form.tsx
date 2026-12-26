import { composing } from "./composing";
import { quiet } from "./failed";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { brand } from "./brand";
import { answers, complaint, digitOption, first, type FormData, type Given, ownWords, picked, progress } from "./formAnswers";
import type { DialogAnswer } from "./ipc";
import { AskFirst } from "./kit/AskFirst";
import { Button } from "./kit/parts";
import { Select } from "./kit/Select";
import { StepPicture } from "./StepFiles";
import { ux } from "./uxText";
import { cardQuestion, cardTitle, fieldQuestions, type FormBlock, type FormField, type FormSpan, formLayout, type HtmlForm, isFoldCaption, parseHtmlForm, spansText, type SwipeCard } from "./vendor/omp-form/form";
import "./form.css";

const Words = ({ spans }: { spans: readonly FormSpan[] }) => <>{spans.map((s, i) => { const T = s.style; const text = brand(s.text); return T ? <T key={i}>{text}</T> : text; })}</>;

/** What stands between the questions, for reading: text, lists, tables, code, pictures. Nothing of it runs, and nothing is fetched from the net. */
function Block({ block, projectId }: { block: FormBlock; projectId: string | null }) {
  switch (block.kind) {
    case "text": return block.heading ? <h4><Words spans={block.spans} /></h4> : <p><Words spans={block.spans} /></p>;
    case "list": { const items = block.items.map((item, i) => <li key={i}><Words spans={item} /></li>); return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>; }
    case "pre": return <pre tabIndex={0}>{brand(block.text)}</pre>;
    case "mermaid": return <pre tabIndex={0}>{brand(block.source)}</pre>;
    case "table": return (
      <div className="form-wide" tabIndex={0}><table>
        {block.headerRows > 0 && <thead>{block.rows.slice(0, block.headerRows).map((r, i) => <tr key={i}>{r.map((c, j) => <th key={j}><Words spans={c} /></th>)}</tr>)}</thead>}
        <tbody>{block.rows.slice(block.headerRows).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}><Words spans={c} /></td>)}</tr>)}</tbody>
      </table></div>
    );
    case "svg": return <Drawing alt={block.alt} markup={block.markup} />;
    case "image":
      if (/^data:image\/(png|jpeg|gif|webp|svg\+xml)[;,]/i.test(block.src)) return <Figure alt={block.alt} src={block.src} />;
      if (projectId && !/^[a-z][a-z0-9+.-]*:\/\/(?!\/)|^\/\//i.test(block.src)) return <figure><StepPicture projectId={projectId} path={block.src.replace(/^file:\/\//, "")} />{block.alt && <figcaption>{brand(block.alt)}</figcaption>}</figure>;
      return <p className="form-hint">{ux.formPicture(brand(block.alt))}</p>;
    default: return null;
  }
}
const Figure = ({ src, alt }: { src: string; alt: string }) => <figure><img src={src} alt={brand(alt)} />{alt && <figcaption>{brand(alt)}</figcaption>}</figure>;

/** A drawing, as a picture: so it can neither run nor load anything. It is lettered like the window. */
function Drawing({ markup, alt }: { markup: string; alt: string }) {
  const [font, setFont] = useState("");
  useEffect(() => { let live = true; void import("./fonts/data").then((m) => { if (live) setFont(m.default); }, quiet("the form uses the font of this computer")); return () => { live = false; }; }, []);
  const src = useMemo(() => {
    const letters = `<style>${font && `@font-face{font-family:Inter;font-weight:100 900;src:url(${font})}`}text:not([font-family*=mono]){font-family:Inter,system-ui,sans-serif}</style>`;
    const named = /\sxmlns=/.test(markup) ? markup : markup.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(named.replace(/^<svg(?:"[^"]*"|'[^']*'|[^>"'])*>/i, (open) => (open.endsWith("/>") ? open : open + letters)))}`;
  }, [markup, font]);
  return <Figure alt={alt} src={src} />;
}

/** What was filled in, by question card, while the person looks at something else in the window. */
const half = new Map<string, Given[]>();
/** The same for a stack of cards: what was said to each. */
const verdicts = new Map<string, ReadonlyMap<number, boolean | null>>();

/** The notes beside the answers, by question card: question and words. */
const noted = new Map<string, ReadonlyMap<string, string>>();
type Notes = readonly [ReadonlyMap<string, string>, (question: string, words: string) => void];
function useNotes(id: string): Notes {
  const [notes, setNotes] = useState<ReadonlyMap<string, string>>(() => noted.get(id) ?? new Map());
  return [notes, (question, words) => setNotes((was) => { const next = new Map(was).set(question, words); noted.set(id, next); return next; })];
}
/** What the notes say to the AI, after the answers: the engine takes no other field in a form. */
export const notesText = (notes: ReadonlyMap<string, string>): string => { const said = [...notes].filter(([, words]) => words.trim()); return said.length === 0 ? "" : `My notes on the answers I just gave:\n${said.map(([question, words]) => `- ${question}: ${words.trim()}`).join("\n")}`; };
/** A few words of the person's own beside an answer. */
function Note({ question, notes: [notes, put] }: { question: string; notes: Notes }) {
  const words = notes.get(question);
  return <div className="form-note" data-added="">{words === undefined ? <Button quiet dense onClick={() => put(question, "")}>{ux.formNote}</Button>
    : <input className="form-text" type="text" autoFocus={words === ""} autoComplete="off" aria-label={ux.formNoteOn(question)} placeholder={ux.formNoteHint} value={words} onChange={(e) => put(question, e.target.value)} />}</div>;
}

/** One question's answer: its options and the person's own words, a list, or a box. */
function Field({ field, given, question, onGiven, left, onLeft }: { field: FormField; given: Given; question: string; onGiven: (g: Given) => void; left: boolean; onLeft: () => void }) {
  const group = useId();
  const wrong = complaint(field, given, left);
  const label = field.label.length > 0 && <span className="form-label"><Words spans={field.label} />{field.required && <span aria-hidden="true"> *</span>}</span>;
  const say = wrong && <p className="form-wrong" role="status">{ux.formWrong(wrong)}</p>;
  if (field.kind === "text") {
    const box = { className: `form-text${["number", "date", "time", "month", "week", "datetime-local", "color"].includes(field.type) ? " short" : ""}`, "aria-label": question, "aria-required": field.required, placeholder: brand(field.placeholder) || undefined, value: given.text, onBlur: onLeft };
    return (
      <div className="form-field">{label}
        {field.multiline ? <textarea {...box} rows={Math.min(12, Math.max(field.rows, given.text.split("\n").length))} onChange={(e) => onGiven({ ...given, text: e.target.value })} />
          : <input {...box} type={["email", "url", "tel", "search"].includes(field.type) ? "text" : field.type} min={field.min} max={field.max} step={field.type === "number" ? "any" : undefined} autoComplete="off" onChange={(e) => onGiven({ ...given, text: e.target.value })} />}
        {field.type === "range" && <span className="form-hint">{given.text}</span>}{say}
      </div>
    );
  }
  if (field.select && !field.multi) return (
    <div className="form-field">{label}<Select label={question} value={String([...given.checked][0] ?? "")} choices={field.options.map((o, i) => ({ id: String(i), label: brand(spansText(o.label)) || o.value, disabled: o.disabled }))} onChange={(id) => onGiven(picked(field, given, Number(id)))} />{say}</div>
  );
  let number = 0;
  return (
    <fieldset className="form-field" role={field.multi ? "group" : "radiogroup"} aria-label={question} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) onLeft(); }}
      onKeyDown={(e) => { const to = (e.target as HTMLElement).matches("input[type=radio], input[type=checkbox]") ? digitOption(field, e.key) : null; if (to !== null) { e.preventDefault(); onGiven(picked(field, given, to)); e.currentTarget.querySelector<HTMLElement>(`[data-option="${to}"]`)?.focus(); } }}>
      {label}
      {field.options.map((o, i) => (
        <label key={i} className="form-option">
          <input type={field.multi ? "checkbox" : "radio"} className={field.multi ? "k-tick" : "k-dot"} data-option={i} name={field.multi ? undefined : group} checked={given.checked.has(i)} disabled={o.disabled} onChange={() => onGiven(picked(field, given, i))} />
          <span><Words spans={o.label} /></span>{!o.disabled && ++number <= 9 && field.options.length > 1 && <kbd aria-hidden="true">{number}</kbd>}
        </label>
      ))}
      {field.other && <div className={`form-own${given.otherOn ? " on" : ""}`}><input className="form-text" type="text" aria-label={`Your own answer: ${question}`} placeholder={field.multi ? ux.formOwnToo : ux.formOwn} value={given.other} autoComplete="off"
        onFocus={() => { if (given.other.trim() && !given.otherOn) onGiven(ownWords(field, given, given.other)); }} onChange={(e) => onGiven(ownWords(field, given, e.target.value))} /></div>}
      {say}
    </fieldset>
  );
}

/** The engine's question form, drawn in the window itself: every question in view with what is needed to decide it, what the AI recommends chosen, room for other
 *  words, and Submit always at hand. How a form is read and what is sent are the engine's own (src/vendor/omp-form). */
export function FormDialog({ html, answer, id = html, projectId = null, timeoutMs }: { html: string; answer: (a: DialogAnswer, note?: string) => void; /** Keeps what was filled in while the card is not on the screen. */ id?: string; projectId?: string | null; timeoutMs?: number }) {
  const form = useMemo(() => parseHtmlForm(html), [html]);
  const [ended, setEnded] = useState(false);
  // What was sent stays kept, so that it stands there again when the host does not take the answer; never where a secret is asked for.
  const end = (a: DialogAnswer, note?: string) => { if (ended) return; setEnded(true); if (a.type !== "data" || /type\s*=\s*["']?password/i.test(html)) { half.delete(id); verdicts.delete(id); noted.delete(id); } answer(a, note); };
  const props = { form, projectId, id, timeoutMs, onSend: (data: FormData, notes: ReadonlyMap<string, string>) => end({ type: "data", data: data as Extract<DialogAnswer, { type: "data" }>["data"] }, notesText(notes) || undefined), onSkip: () => end({ type: "cancel" }) };
  if (!form.cards.length && !form.fields.length && !form.sections.some((s) => s.blocks.length || s.title.length)) return <Shell title="Questions" clock={null} touched={false} onSkip={props.onSkip} foot={null} onKeyDown={() => {}}><div className="form-body"><p role="alert">The form could not be read.</p></div></Shell>;
  return form.cards.length > 0 ? <Deck {...props} /> : <Questions {...props} />;
}
interface Asked { form: HtmlForm; projectId: string | null; id: string; timeoutMs?: number; onSend: (data: FormData, notes: ReadonlyMap<string, string>) => void; onSkip: () => void }

/** The engine's clock: when it runs out the answers go as they stand, a moment before the engine would take its own. */
function useClock(timeoutMs: number | undefined, send: () => void): string | null {
  const [since] = useState(() => Date.now());
  const [now, setNow] = useState(since);
  useEffect(() => { if (!timeoutMs) return; const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t); }, [timeoutMs]);
  const left = timeoutMs ? timeoutMs - (now - since) - 1000 : null;
  const latest = useRef(send);
  latest.current = send;
  useEffect(() => { if (left !== null && left <= 0) latest.current(); }, [left !== null && left <= 0]); // eslint-disable-line react-hooks/exhaustive-deps
  return left === null ? null : ux.formClock(Math.max(0, Math.ceil(left / 1000)));
}

function Shell({ skip = "Skip", title, count, clock, touched, onSkip, foot, children, onKeyDown }: { skip?: string; title: string; count?: string; clock: string | null; touched: boolean; onSkip: () => void; foot: ReactNode; children: ReactNode; onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="form" role="dialog" aria-label={title} onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); if (touched) setAsking(true); else onSkip(); } else onKeyDown(e); }}>
      <div className="form-head"><strong>{title}</strong>{count && <span role="status">{count}</span>}</div>
      {children}
      <div className="form-foot"><span>{clock}</span>
        {asking ? <AskFirst started label="" question={ux.formSkip} yes="Yes, skip" no="Keep answering" onNo={() => setAsking(false)} onYes={onSkip} />
          : <>{foot}<Button big quiet onClick={() => (touched ? setAsking(true) : onSkip())}>{skip}</Button></>}
      </div>
    </div>
  );
}

function Questions({ form, projectId, id, timeoutMs, onSend, onSkip }: Asked) {
  const names = useMemo(() => fieldQuestions(form), [form]);
  const layout = useMemo(() => formLayout(form), [form]);
  const [given, setGiven] = useState(() => half.get(id) ?? first(form));
  const [left, setLeft] = useState<ReadonlySet<number>>(new Set());
  const [touched, setTouched] = useState(() => half.has(id));
  const body = useRef<HTMLDivElement>(null);
  const change = (i: number, g: Given) => setGiven((all) => { const next = all.map((a, n) => (n === i ? g : a)); half.set(id, next); setTouched(true); return next; });
  const notes = useNotes(id);
  const send = () => onSend(answers(form, given), notes[0]);
  const clock = useClock(timeoutMs, send);
  const { done, of } = progress(form, given);
  // The keyboard starts on the first question: on what is recommended, else its first option or its box.
  useLayoutEffect(() => { (body.current?.querySelector<HTMLElement>(".form-field input:checked") && body.current.querySelector<HTMLElement>(".form-field")?.querySelector<HTMLElement>("input:checked") || body.current?.querySelector<HTMLElement>(".form-field :is(input, textarea, button):not(:disabled)"))?.focus({ preventScroll: true }); }, []);
  /** Enter: on to the next question, after the last one to Submit. Command or Control with Enter sends from anywhere. */
  const key = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" || composing(e) || e.defaultPrevented) return;
    const at = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey) { e.preventDefault(); send(); return; }
    if (!at.matches("input") ) return;
    e.preventDefault();
    const fields = [...e.currentTarget.querySelectorAll<HTMLElement>(".form-field")];
    const next = fields[fields.indexOf((at.closest<HTMLElement>(".form-note")?.previousElementSibling ?? at.closest(".form-field")) as HTMLElement) + 1];
    (next ? next.querySelector<HTMLElement>("input:checked") ?? next.querySelector<HTMLElement>(":is(input, textarea, button):not(:disabled)") : e.currentTarget.querySelector<HTMLElement>(".form-foot .main"))?.focus();
  };
  const parts = (of: typeof layout.intro) => of.flatMap(({ section, start, end }) => {
    const s = form.sections[section];
    return [
      start === 0 && s.title.length > 0 && <h3 key={`t${section}`}><Words spans={s.title} /></h3>,
      ...s.blocks.slice(start, end).map((block, n) => {
        const at = start + n;
        if (block.kind !== "field") return isFoldCaption(s.blocks, at, undefined, (f) => names.get(f)) ? <h3 key={`${section}.${at}`}><Words spans={block.kind === "text" ? block.spans : []} /></h3> : <Block key={`${section}.${at}`} block={block} projectId={projectId} />;
        const i = form.fields.indexOf(block.field);
        const question = brand(names.get(block.field) ?? block.field.name);
        return <div key={`${section}.${at}`}><Field field={block.field} given={given[i]} question={question} onGiven={(g) => change(i, g)} left={left.has(i)} onLeft={() => setLeft((l) => (l.has(i) ? l : new Set(l).add(i)))} />{block.field.kind !== "text" && <Note question={question} notes={notes} />}</div>;
      }),
    ];
  });
  return (
    <Shell title={of === 1 ? "A question" : `${of} questions`} count={of > 1 ? `${done} of ${of} answered` : undefined} clock={clock} touched={touched} onSkip={onSkip} onKeyDown={key} foot={<Button main big keys="mod+enter" onClick={send}>Submit</Button>}>
      <div className="form-body" ref={body}>
        {layout.intro.length > 0 && <div className="form-q">{parts(layout.intro)}</div>}
        {layout.groups.map((g) => <div className="form-q" key={g.index}>{parts(g.parts)}</div>)}
      </div>
      {form.fields.some((f, i) => complaint(f, given[i], left.has(i))) && <p className="form-wrong form-all" role="status">Some answers are missing or not valid.</p>}
    </Shell>
  );
}

/** Quick yes-or-no cards, one at a time, with the keyboard's left and right; at the end all verdicts, each to be changed, before they are sent. */
function Deck({ form, projectId, id, timeoutMs, onSend, onSkip }: Asked) {
  const cards = form.cards.filter((c) => c.name);
  const [said, setSaid] = useState<ReadonlyMap<number, boolean | null>>(() => verdicts.get(id) ?? new Map());
  const [at, setAt] = useState(() => verdicts.get(id)?.size ?? 0);
  const root = useRef<HTMLDivElement>(null);
  const notes = useNotes(id);
  const send = () => onSend(Object.fromEntries(cards.flatMap((c, i) => { const v = said.get(i); return v === undefined || v === null ? [] : [[c.name, v]]; })), notes[0]);
  const clock = useClock(timeoutMs, send);
  const say = (v: boolean | null) => { setSaid((s) => { const next = new Map(s).set(at, v); verdicts.set(id, next); return next; }); setAt(Math.max(at + 1, 0)); };
  const card: SwipeCard | undefined = cards[at];
  useLayoutEffect(() => root.current?.focus({ preventScroll: true }), [at]);
  const verdict = (i: number) => { const v = said.get(i); return v === undefined || v === null ? "Skipped" : brand(v ? cards[i].yes : cards[i].no); };
  const intro = form.sections.flatMap((s, i) => [s.title.length > 0 && <h3 key={`t${i}`}><Words spans={s.title} /></h3>, ...s.blocks.map((b, j) => <Block key={`${i}.${j}`} block={b} projectId={projectId} />)]);
  return (
    <Shell skip={cards.length > 1 && card ? "Skip all" : "Skip"} title={cards.length === 1 ? "A quick question" : `${cards.length} quick questions`} count={card ? `${at + 1} of ${cards.length}` : "Done"} clock={clock} touched={said.size > 0} onSkip={onSkip}
      onKeyDown={(e) => {
        if ((e.target as HTMLElement).matches("input")) return;
        if (!card || e.metaKey || e.ctrlKey || e.altKey) return;
        const v = e.key === "ArrowRight" ? true : e.key === "ArrowLeft" ? false : e.key === "ArrowDown" ? null : undefined;
        if (v !== undefined) { e.preventDefault(); say(v); } else if (e.key === "Backspace" && at > 0) { e.preventDefault(); setAt(at - 1); }
      }}
      foot={card ? <><Button main big onClick={() => say(true)}>{brand(card.yes)} →</Button><Button big onClick={() => say(false)}>← {brand(card.no)}</Button>{cards.length > 1 && <Button big quiet onClick={() => say(null)}>Skip</Button>}{at > 0 && <Button big quiet onClick={() => setAt(at - 1)}>Back</Button>}</> : <Button main big onClick={send}>Submit</Button>}>
      <div className="form-body" ref={root} tabIndex={-1}>
        {at === 0 && intro.length > 0 && <div className="form-q">{intro}</div>}
        {card
          ? <div className="form-card" key={at}><h3>{brand(cardQuestion(card))}</h3>{card.blocks.map((b, i) => (i === cardTitle(card) ? null : <Block key={i} block={b} projectId={projectId} />))}<Note question={brand(cardQuestion(card))} notes={notes} /></div>
          : <ul className="form-verdicts">{cards.map((c, i) => <li key={c.name}><span>{brand(cardQuestion(c))}</span><strong>{verdict(i)}</strong><Button onClick={() => setAt(i)}>Change</Button></li>)}</ul>}
      </div>
    </Shell>
  );
}
