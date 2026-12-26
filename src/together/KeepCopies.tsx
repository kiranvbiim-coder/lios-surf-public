import { useState } from "react";
import { open } from "../dialog";
import { invoke } from "../host";
import { Button } from "../kit/parts";
import { Sheet } from "../kit/Sheet";
import type { DocsSource, TeamSource } from "../../team/ui/source.ts";
import { copiesOf } from "./keep";

export function KeepCopies({ source, docs }: { source: TeamSource; docs: DocsSource }) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [said, setSaid] = useState("");
  const keep = async () => {
    const folder = (await open({ directory: true, title: "Where to keep the copies" })) as string | null;
    if (!folder) return;
    setAsking(false); setBusy(true); setSaid("");
    try {
      const { copies, missed } = await copiesOf(source, docs);
      const at = await invoke<string>("keep_copies", { folder, copies });
      setSaid(`${copies.length} files are in ${at}.${missed.length ? ` Not copied: ${missed.join(", ")}.` : ""}`);
    } catch (e) { setSaid(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  return <>
    <Button disabled={busy} onClick={() => setAsking(true)}>{busy ? "Copying…" : "Keep copies"}</Button>
    {said && <span role="status"> {said}</span>}
    {asking && <Sheet title="Keep copies of the team's work?" size="small" onClose={() => setAsking(false)} data-testid="keep-copies"
      foot={<><Button ink onClick={() => void keep()}>Choose a folder</Button><Button autoFocus onClick={() => setAsking(false)}>Not now</Button></>}>
      <p>Every document you may read and the messages held here become ordinary files with their words only: tables and formatting are not kept. They are not locked: anyone who gets them can read them.</p>
    </Sheet>}
  </>;
}
