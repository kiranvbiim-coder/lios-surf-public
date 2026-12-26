import { useEffect, useId, useState } from "react";
import { Button } from "../../team/ui/parts.tsx";

const END = 6, LINE = 40;
/** What is typed back from the paper: its last signs, without the spaces somebody puts between. */
export const endFits = (key: string, typed: string): boolean => typed.replace(/\s/g, "") === key.slice(-END);
const plain = (e: unknown) => String(e).replace(/^Error: /, "");

/** The rescue key is taken out of here on paper or a stick, and shown to be there. Until then the host keeps it in the Keychain and offers it again; afterwards it is
 *  nowhere in LiOS. In the window it lives in this screen alone: no store, no log, no clipboard. */
export function RescueKey({ team, secret, again, save, qr, print, onDone, onLater }: { team: string; again?: true; /* it takes the old one's place */ secret: string; save: () => Promise<boolean | string>; /* a sentence: saved, and what to know about the place */ qr: () => Promise<string[]>; print: () => Promise<unknown>; /** Rejects while the Keychain still holds the key: it waits on. */ onDone: () => Promise<void>; onLater: () => void }) {
  const [code, setCode] = useState<string[] | null>(null), [busy, setBusy] = useState(false), [said, setSaid] = useState(""), [taken, setTaken] = useState(false), [typed, setTyped] = useState(""), id = useId();
  useEffect(() => { let here = true; qr().then((rows) => { if (here) setCode(rows); }).catch((e: unknown) => { if (here) setSaid(plain(e)); }); return () => { here = false; }; }, []); // one picture for one key: the screen is made anew for another
  const run = (what: () => Promise<unknown>) => { setBusy(true); setSaid(""); what().then((did) => { if (did !== false) setTaken(true); if (typeof did === "string") setSaid(did); }).catch((e: unknown) => setSaid(plain(e))).finally(() => setBusy(false)); };
  const fits = endFits(secret, typed), wrong = !fits && typed.replace(/\s/g, "").length >= END;
  return <div className="teampart-middle rescue"><h1>{again ? "Your new rescue key" : "Your rescue key"}</h1>
    <p>Keep this key on paper or on a USB stick, away from this computer, best twice in two places. If this computer is lost, it makes you the owner again on a new one. Nothing else can.</p>
    <p>It does not bring back documents shared with only some people: if everybody who has one loses their computers, that document is gone.</p>
    <p className="mut">Whoever has this key can act as the owner. Show it to nobody. Once you press Next, LiOS keeps no copy{again ? ", and the old key is dead. Destroy it then" : ""}.</p>
    <div className="rescue-ways"><Button main={!taken} disabled={busy || !code} onClick={() => run(print)}>Print</Button><Button disabled={busy} onClick={() => run(save)}>Save to a USB stick…</Button></div>
    {said && <p role="alert">{said}</p>}
    <form onSubmit={(e) => { e.preventDefault(); if (fits && !busy) { setBusy(true); setSaid(""); onDone().catch((e: unknown) => { setSaid(plain(e)); setBusy(false); }); } }}><label className="field" htmlFor={id}>The last {END} signs of your key, from the paper or the file</label>
      <input id={id} className="t-input" value={typed} autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}w` : undefined} onChange={(e) => setTyped(e.target.value)} />
      {wrong && <p id={`${id}w`} role="alert">That is not the end of your key. Look at the paper once more.</p>}
      <div className="rescue-ways"><Button main type="submit" disabled={!fits || busy}>Next</Button><Button quiet onClick={onLater}>Do it later</Button></div>
      <p className="mut">{again ? "Until then your old key goes on working. If you do it later, this new one is thrown away." : "Until then the key waits on this computer. If the computer is lost before that, nobody can ever become the owner of this team again."}</p></form>
    <div className="rescue-paper" aria-hidden="true"><h2>Rescue key of {team}</h2><p>{new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. Whoever has this key can act as the owner. Show it to nobody.</p>
      {code && <svg viewBox={`-4 -4 ${code.length + 8} ${code.length + 8}`} shapeRendering="crispEdges"><path d={code.flatMap((row, y) => [...row].flatMap((on, x) => (on === "1" ? [`M${x} ${y}h1v1h-1z`] : []))).join("")} /></svg>}
      <pre>{secret.match(new RegExp(`.{1,${LINE}}`, "g"))?.join("\n")}</pre><p>The last {END} signs: <b>{secret.slice(-END)}</b></p></div>
  </div>;
}
