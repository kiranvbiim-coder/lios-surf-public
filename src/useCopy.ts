import { useState } from "react";
import { tell } from "./failed";

/** A "Copy" button: says "Copied" for a moment, and only when the clipboard took it. */
export function useCopy(): [copied: boolean, copy: (text: string) => void] {
  const [copied, setCopied] = useState(false);
  return [copied, (text) => void Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }, tell("That could not be copied."))];
}
