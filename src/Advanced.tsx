import { useState } from "react";
import { setDevView, useDevAccess, useDevView } from "./devView";
import { Fold, Tick } from "./kit/parts";

/** Settings > Advanced: folded away until opened. Holds the Developer mode switch, which is absent when an administrator has forbidden it. */
export function Advanced({ open: led, onOpen }: { open?: boolean; onOpen?: (open: boolean) => void }) {
  const dev = useDevView(), [own, setOwn] = useState(false), open = led ?? own;
  const { allowed } = useDevAccess();
  if (!allowed) return null;
  return (
    <section data-testid="advanced">
      <Fold title={<span role="heading" aria-level={3}>Advanced</span>} open={open} onToggle={() => (onOpen ?? setOwn)(!open)}>
        <Tick on={dev} onChange={setDevView}>Developer mode: raw steps behind each answer, commands that start with / and every advanced setting. For troubleshooting; leave off otherwise.</Tick>
      </Fold>
    </section>
  );
}
