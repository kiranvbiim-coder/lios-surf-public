import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { draftsOf } from "./drafts.ts";
import { mentionQueryAt } from "./mentions.ts";
import { Button, Face, Notice, useDraft } from "./parts.tsx";
import type { MessageView, Person, TeamSource } from "./source.ts";
import { bytes, names } from "./words.ts";

/** Grows a text box with its text, up to its CSS maximum. */
export function useGrow(value: string) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { const t = ref.current; if (t) { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; } }, [value]);
  return ref;
}

/** True while an input method (Hindi, Tamil, Japanese, ...) still builds a word: Enter then belongs to it, not to us. 229 covers Safari, which ends the composition before keydown. */
export const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229;

/** People offered at once after "@". */
const PICK = 8;

/** A view of the conversation's draft (drafts.ts). It holds nothing of its own that could be lost with it. */
export function Composer({ source, room, label, people, onEditLast }: { source: TeamSource; room: string; label: string; people: readonly Person[]; onEditLast: () => void }) {
  const drafts = draftsOf(source), d = useDraft(source, (x) => x.get(room)), { text, files, reply, failed, again } = d;
  const [query, setQuery] = useState<string | null>(null), [pickAt, setPickAt] = useState(0);
  const area = useGrow(text), input = useRef<HTMLInputElement>(null), listId = useId(), caret = useRef<number | null>(null), me = source.me().id;
  const q = query?.toLocaleLowerCase(), all = q === undefined ? [] : people.filter((p) => p.id !== me && !p.removed && [p.name, ...p.name.split(/\s+/)].some((part) => part.toLocaleLowerCase().startsWith(q))), more = Math.max(0, all.length - PICK), found = all.slice(0, PICK);
  const open = found.length > 0, at = Math.min(pickAt, found.length - 1);
  useLayoutEffect(() => { if (caret.current !== null) { area.current?.setSelectionRange(caret.current, caret.current); caret.current = null; } }, [text, area]);

  const change = (value: string, at: number) => { drafts.set(room, { text: value }); setQuery(mentionQueryAt(value, at)); setPickAt(0); };
  const pick = (p: Person) => {
    const end = area.current!.selectionStart, start = text.slice(0, end).lastIndexOf("@");
    caret.current = start + p.name.length + 2; drafts.set(room, { text: `${text.slice(0, start)}@${p.name} ${text.slice(end)}`, picked: [...d.picked, p.id] }); setQuery(null); area.current!.focus();
  };
  const send = () => { setQuery(null); void drafts.send(room, people); };
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing(e)) return;
    if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setPickAt((at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); return; }
    if (open && (e.key === "Enter" || e.key === "Tab") && !e.shiftKey) { e.preventDefault(); pick(found[at]!); return; }
    if (e.key === "Escape" && (open || reply)) { e.preventDefault(); if (open) setQuery(null); else drafts.set(room, { reply: undefined }); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.altKey) { e.preventDefault(); send(); return; }
    if (e.key === "ArrowUp" && !text) { e.preventDefault(); onEditLast(); }
  };
  const add = (list: Iterable<File>) => { const next = source.can.files ? [...list] : []; if (next.length) { drafts.set(room, { files: [...files, ...next], again: again.filter((n) => !next.some((f) => f.name === n)) }); area.current?.focus(); } };

  return <>
    {failed && <div className="unsent"><Notice tone="bad" title="Your message is not saved">{failed} Everything is still in the box.</Notice></div>}
    <div className="t-composer" onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); add(e.dataTransfer.files); } }}>
      {open && <ul className="pick" role="listbox" id={listId} aria-label="People">{found.map((p, i) => { const twin = people.some((x) => x.id !== p.id && x.name === p.name);
        return <li key={p.id} id={`${listId}-${i}`} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); pick(p); }} onMouseMove={() => setPickAt(i)}><Face person={p} size="s" /><bdi title={p.name}>{p.name}</bdi><span className="mut tiny">{[twin && p.about, !p.here && "away"].filter(Boolean).join(", ")}</span></li>; })}{more > 0 && <li className="mut" role="presentation">{more} more. Type on to find them.</li>}</ul>}
      {again.length > 0 && <div className="asks" role="status"><span className="t-grow warnt">Attach again: {again.join(", ")}. LiOS was closed before {again.length === 1 ? "it was" : "they were"} sent.</span><Button quiet onClick={() => { drafts.set(room, { again: [] }); area.current?.focus(); }}>Leave out</Button></div>}
      {(reply || files.length > 0) && <div className="chips">
        {reply && <div className="t-chip"><span>Reply to <bdi>{names([reply.from], people, me)}</bdi>: {reply.text}</span><Button quiet dense aria-label="Don't reply to that" onClick={() => { drafts.set(room, { reply: undefined }); area.current?.focus(); }}>×</Button></div>}
        {files.map((f, i) => <div className="t-chip" key={i}><span>{f.name}, {bytes(f.size)}</span><Button quiet dense aria-label={`Remove ${f.name}`} onClick={() => { drafts.set(room, { files: files.filter((_, n) => n !== i) }); area.current?.focus(); }}>×</Button></div>)}
      </div>}
      <div className="line">
        {source.can.files && <Button quiet icon="plus" label="Attach a file" onClick={() => input.current?.click()} />}
        {source.can.files && <input ref={input} type="file" multiple hidden onChange={(e) => { add(e.target.files ?? []); e.target.value = ""; }} />}
        <textarea ref={area} rows={1} dir="auto" value={text} aria-label={label} placeholder={label} role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined} aria-activedescendant={open ? `${listId}-${at}` : undefined}
          onChange={(e) => { change(e.target.value, e.target.selectionStart); if (e.target.value) source.typing(room); }} onKeyDown={key} onBlur={() => setQuery(null)}
          onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); add(e.clipboardData.files); } }} />
        <Button main icon="arrowUp" label="Send" title={text.trim() || files.length ? "Send" : "Write something first"} disabled={!text.trim() && !files.length} onClick={() => { send(); area.current?.focus(); }} />
      </div>
    </div>
  </>;
}

/** Changing a message in place. The new words are a draft too: they are still there after looking at another conversation. */
export function EditMessage({ message, text, onText, onSave, onDelete, onClose }: { message: MessageView; text: string; onText: (t: string) => void; onSave: (text: string) => Promise<boolean>; onDelete: () => void; onClose: () => void }) {
  const area = useGrow(text), [busy, setBusy] = useState(false), [asking, setAsking] = useState(false), doing = useRef(false), empty = !text.trim(), same = text === message.text;
  useLayoutEffect(() => { const t = area.current!; t.focus(); t.setSelectionRange(t.value.length, t.value.length); }, [area]);
  const save = async () => { if (empty || doing.current) return; if (same) { onClose(); return; } doing.current = true; setBusy(true); const ok = await onSave(text.trim()); doing.current = false; if (ok) onClose(); else setBusy(false); };
  return <div className="t-composer"><div className="line">
    <textarea ref={area} rows={1} dir="auto" aria-label="Change your message" value={text} onChange={(e) => { setAsking(false); onText(e.target.value); }}
      onKeyDown={(e) => { if (composing(e)) return; if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (same) onClose(); else setAsking(true); } else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void save(); } }} />
    <Button quiet onClick={onClose}>Cancel</Button><Button main disabled={empty || busy} onClick={() => void save()}>Save</Button></div>
    {empty ? <div className="asks" role="status"><span className="t-grow">Nothing is left of it. Delete the message instead?</span><Button danger onClick={onDelete}>Delete it</Button></div>
      : asking && <div className="asks" role="status"><span className="t-grow">Leave the message as it was?</span><Button autoFocus onClick={() => { setAsking(false); area.current?.focus(); }}>Keep writing</Button><Button danger onClick={onClose}>Throw my change away</Button></div>}
  </div>;
}
