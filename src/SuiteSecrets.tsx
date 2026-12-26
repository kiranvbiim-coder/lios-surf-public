import { useEffect, useState } from "react";
import { Button, Field, Tick } from "./kit/parts";
import { Status } from "./pageParts";
import { type KeyStatus, suiteSecretClear, suiteSecretSet, suiteSecretStatus } from "./ipc";

/** What the screen asks of the host. The host only ever answers with `KeyStatus`: whether each key is saved, never what it is. */
export interface KeyApi {
  status: (suite: string) => Promise<KeyStatus[]>;
  set: (suite: string, key: string, value: string, agreed?: boolean) => Promise<KeyStatus[]>;
  clear: (suite: string, key: string) => Promise<KeyStatus[]>;
}

export const hostKeys: KeyApi = { status: suiteSecretStatus, set: suiteSecretSet, clear: suiteSecretClear };

export interface Badge { text: string; tone: "ok" | "bad" | "off" }

/** How one key reads: saved, needed (the Suite will not start without it) or optional. */
export function badge(k: KeyStatus): Badge {
  if (k.set) return { text: "Saved", tone: "ok" };
  return k.required ? { text: "Needs a key", tone: "bad" } : { text: "Optional", tone: "off" };
}

/** The keys a Suite cannot start without that are not saved yet. */
export const missingKeys = (keys: KeyStatus[]) => keys.filter((k) => k.required && !k.set);

/** `value` is the typed text; it is removed from whatever the host said, in case an error ever echoed it. */
function plain(e: unknown, doing: string, value = ""): string {
  const raw = String(e).replace(/^Error:\s*/, "");
  const said = value.length >= 4 ? raw.split(value).join("") : raw;
  return `Couldn't ${doing}. ${said}`;
}

export type KeyResult = { keys: KeyStatus[]; problem?: undefined } | { keys?: undefined; problem: string };

/** Saves one key. The typed value goes to the host and is not kept: the caller clears its field first. */
export async function saveKey(api: KeyApi, suite: string, key: string, value: string, agreed?: boolean): Promise<KeyResult> {
  try { return { keys: await api.set(suite, key, value, agreed) }; } catch (e) { return { problem: plain(e, "save that key", value) }; }
}

export async function removeKey(api: KeyApi, suite: string, key: string): Promise<KeyResult> {
  try { return { keys: await api.clear(suite, key) }; } catch (e) { return { problem: plain(e, "remove that key") }; }
}

/** The drafts without one key's text. */
export const withoutDraft = (drafts: Record<string, string>, id: string): Record<string, string> => { const { [id]: _gone, ...rest } = drafts; return rest; };

/** The rows, as pure presentation: what is shown depends only on what the host said (saved or not), never on a value. */
export function KeyRows({ keys, drafts, replacing, problem, busy, ticked, onTick, onType, onSave, onRemove, onReplace }: {
  keys: KeyStatus[]; drafts: Record<string, string>; replacing: string | null; problem: string | null; busy: boolean;
  /** Keys whose words are ticked. */ ticked?: ReadonlySet<string>; onTick?: (id: string, on: boolean) => void;
  onType: (id: string, text: string) => void; onSave: (id: string) => void; onRemove: (id: string) => void; onReplace: (id: string | null) => void;
}) {
  return (
    <section className="suite-keys" aria-label="Keys this Suite needs" data-testid="suite-keys">
      <h4>Keys this Suite needs</h4>
      {keys.map((k) => {
        const b = badge(k);
        const typing = !k.set || replacing === k.id;
        return (
          <div key={k.id} className="suite-key" data-testid={`key-${k.id}`}>
            <p className="p-name"><strong>{k.label}</strong> <Status tone={b.tone}>{b.text}</Status></p>
            {k.help && <p className="k-says">{k.help}</p>}
            {k.set && !typing && <p className="k-says">Saved in your computer's password store. LiOS can use it but cannot show it again.</p>}
            {typing && (
              <form className="p-find" onSubmit={(e) => { e.preventDefault(); onSave(k.id); }}>
                <Field type="password" label={k.label} labelHidden aria-label={k.label} placeholder="Paste the key here" autoComplete="new-password" spellCheck={false}
                  data-lpignore="true" data-1p-ignore="true" value={drafts[k.id] ?? ""} onChange={(v) => onType(k.id, v)} />
                {k.agree && <Tick on={ticked?.has(k.id) ?? false} onChange={(on) => onTick?.(k.id, on)}>{k.agree}</Tick>}
                <Button type="submit" disabled={busy || !(drafts[k.id] ?? "").trim() || (!!k.agree && !ticked?.has(k.id))}>{k.set ? "Save the new key" : "Save"}</Button>
                {k.set && <Button quiet onClick={() => onReplace(null)}>Cancel</Button>}
              </form>
            )}
            {k.set && !typing && <div className="k-actions"><Button dense disabled={busy} onClick={() => onReplace(k.id)}>Replace…</Button><Button quiet dense disabled={busy} onClick={() => onRemove(k.id)}>Remove</Button></div>}
          </div>
        );
      })}
      {problem && <p className="k-wrong" role="alert">{problem}</p>}
    </section>
  );
}

/** "Keys this Suite needs": one row per key, with a password field, a Saved state and Remove. */
export function SuiteSecrets({ suite, api = hostKeys, onChanged }: { suite: string; api?: KeyApi; onChanged?: () => void }) {
  const [keys, setKeys] = useState<KeyStatus[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [replacing, setReplacing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => { void api.status(suite).then(setKeys, (e) => { setKeys([]); setProblem(plain(e, "look up the saved keys")); }); }, [api, suite]);
  if (keys?.length === 0 && problem) return <p className="k-wrong" role="alert">{problem}</p>;
  if (!keys || keys.length === 0) return null;
  const done = (r: KeyResult) => { if (r.keys) { setKeys(r.keys); setProblem(null); setReplacing(null); onChanged?.(); } else setProblem(r.problem); setBusy(false); };
  return (
    <KeyRows keys={keys} drafts={drafts} replacing={replacing} problem={problem} busy={busy} ticked={ticked}
      onTick={(id, on) => setTicked((was) => { const next = new Set(was); if (on) next.add(id); else next.delete(id); return next; })}
      onType={(id, text) => setDrafts((d) => ({ ...d, [id]: text }))}
      onReplace={setReplacing}
      onSave={(id) => {
        const value = drafts[id] ?? "";
        setDrafts((d) => withoutDraft(d, id)); // the field is emptied at once; the typed text is not kept anywhere
        setBusy(true);
        void saveKey(api, suite, id, value, ticked.has(id)).then(done);
      }}
      onRemove={(id) => { setBusy(true); void removeKey(api, suite, id).then(done); }} />
  );
}
