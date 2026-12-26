import { Icon } from "../icons";
import { brand } from "../brand";
import type { News } from "../severalChats";
import { ux } from "../uxText";
import "./chatNews.css";

/** What the chats that are not on the screen have to say, in the bar: one that needs an answer first, then what is done, then the message that waits for a place. */
export function ChatNews({ waits, news, later, onGo, onOpen, onSeen, onTakeBack }: { waits: { key: number; title: string }[]; news: News[]; later: string | null; onGo: (key: number) => void; onOpen: (n: News) => void; onSeen: (n: News) => void; onTakeBack: () => void }) {
  const last = news.at(-1);
  return <span className="chat-news" role="status">
    {waits.slice(0, 1).map((w) => <button type="button" key={w.key} className="news-asks" onClick={() => onGo(w.key)}><i className="bar-dot" aria-hidden="true" /><span className="ellipsis">{brand(ux.chatNeeds(w.title))}</span></button>)}
    {waits.length === 0 && last && <span className="news-one"><button type="button" onClick={() => onOpen(last)}><Icon name={last.how === "done" ? "check" : "alert"} size={14} /><span className="ellipsis">{brand((last.how === "done" ? ux.chatDone : last.how === "failed" ? ux.chatFailed : ux.chatStopped)(last.title))}</span></button>
      <button type="button" className="news-x" aria-label="Put this away" onClick={() => onSeen(last)}><Icon name="x" size={12} /></button></span>}
    {waits.length === 0 && !last && later !== null && <button type="button" onClick={onTakeBack} title={ux.takeItBack}><Icon name="clock" size={14} /><span className="ellipsis">{brand(ux.chatLater(later))}</span></button>}
  </span>;
}
