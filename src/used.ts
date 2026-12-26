import { useEffect, useState } from "react";
import { quiet } from "./failed";
import { sessionStats } from "./ipc";
import { chipText, spendFrom } from "./usageLimitLogic";

/** How much this chat used, as short as it goes ("$0.42", "12 requests"); asked when it is shown. Nothing while it is not known. */
export function useUsed(hidden: boolean, shown = true): string | undefined {
  const [used, setUsed] = useState<string>();
  useEffect(() => { if (shown) void sessionStats().then((s) => { const all = chipText(spendFrom(s), null)?.split(" · ")[0].replace(/^About | used$/g, ""); setUsed(hidden && all?.includes("$") ? "Hidden" : all || undefined); }, quiet("no figure is shown then")); }, [hidden, shown]);
  return used;
}
