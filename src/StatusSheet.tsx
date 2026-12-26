import { useEffect, useRef } from "react";
import { Modal } from "./Modal";
import { useSecond } from "./chat/useSecond";
import { type Chats, inFront } from "./severalChats";
import { statusNow } from "./statusNow";
import "./status.css";

/** What runs, what is done and what waits for the person, at any time (`/status`). The AI is not asked and goes on. */
export function StatusSheet({ chats, onClose }: { chats: Chats; onClose: () => void }) {
  const chat = inFront(chats), now = useSecond(chat.runSince ?? chat.turnStart), box = useRef<HTMLDListElement>(null);
  // The keyboard goes with it and comes back: Escape in the message box would stop the AI.
  useEffect(() => { const was = document.activeElement as HTMLElement | null; box.current?.focus(); return () => was?.focus(); }, []);
  return (
    <Modal title="Status" onClose={onClose}>
      <dl ref={box} tabIndex={-1} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } }} className="status-now" data-testid="status-now" data-added="">
        {statusNow(chats, chat, now).map((l, i) => <div key={i} data-calls={l.calls}><dt>{l.what}</dt><dd>{l.says}{l.more && <span>{l.more}</span>}</dd></div>)}
      </dl>
    </Modal>
  );
}
