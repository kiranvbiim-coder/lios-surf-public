/** One card of "From Limuria" on Home; put away with one press, switched off altogether under Settings, How it looks. */
import { useState } from "react";
import { wish } from "../shell/wish";
import { nextItem, putAway, setNewsOn } from "./items";

export function News() {
  const [item, setItem] = useState(() => nextItem());
  if (!item) return null;
  const away = () => { putAway(item.id); setItem(null); };
  return (
    <aside className="home-news" aria-label="From Limuria" data-testid="from-limuria">
      <small>From Limuria · comes with the app, nothing is fetched</small>
      <b>{item.title}</b><p>{item.says}</p>
      <div>
        <button type="button" className="home-later" onClick={() => { away(); wish("from-limuria", item.id); }}>{item.button}</button>
        <button type="button" className="home-later" onClick={away}>Close</button>
        <button type="button" className="home-later" onClick={() => { setNewsOn(false); setItem(null); }}>No more news</button>
      </div>
    </aside>
  );
}
