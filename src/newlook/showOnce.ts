/** The very first time, the list of chats shows itself once, so that it is known where it is.
 *  Never over the person: any press or key ends it, it shows only a closed list and shuts only the one it opened itself.
 *  A key shuts that one at once; a press is left to the list's own "pressed outside". */
export function showOnce(at: {
  target: EventTarget; seen: () => boolean; mark: () => void; narrow: () => boolean; covered: () => boolean;
  isOpen: () => boolean; held: () => boolean; toggle: () => void;
}): () => void {
  if (at.seen() || at.narrow()) return () => undefined;
  let timer: ReturnType<typeof setTimeout>, mine = false;
  const end = () => { clearTimeout(timer); at.target.removeEventListener("pointerdown", end, true); at.target.removeEventListener("keydown", key, true); };
  const hide = () => { const shut = mine && at.isOpen() && !at.held(); end(); if (shut) at.toggle(); };
  // A modifier on its own is only the start of a chord, and Cmd/Ctrl+B shuts the list by itself: shutting it here too would open it again.
  const key = (e: Event) => {
    const { key: name, metaKey, ctrlKey } = e as KeyboardEvent;
    if (["Meta", "Control", "Shift", "Alt"].includes(name)) return;
    if ((metaKey || ctrlKey) && name?.toLowerCase() === "b") end(); else hide();
  };
  const show = () => {
    if (at.covered()) { timer = setTimeout(show, 600); return; }
    at.mark();
    if (at.isOpen()) return end();
    at.toggle();
    mine = true;
    timer = setTimeout(hide, 2000);
  };
  at.target.addEventListener("pointerdown", end, true);
  at.target.addEventListener("keydown", key, true);
  timer = setTimeout(show, 2400);
  return end;
}
