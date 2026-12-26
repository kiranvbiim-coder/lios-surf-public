import { useEffect, useState } from "react";
import { quiet } from "./failed";
import { browserIsHere } from "./ipc";

/** Under the first browser step on this computer: the browser it needs is fetched once, and until then nothing would move. */
export function BrowserComing() {
  const [coming, setComing] = useState(false);
  useEffect(() => {
    let live = true, again = 0;
    const look = () => void browserIsHere().then((here) => { if (!live) return; setComing(!here); if (!here) again = window.setTimeout(look, 2000); }).catch(quiet("without an answer nothing is said"));
    look();
    return () => { live = false; clearTimeout(again); };
  }, []);
  return coming ? <p className="stepproblem fine" role="status" data-added="">The browser is being fetched, about 450 MB. This happens once and can take a few minutes; the step goes on by itself.</p> : null;
}
