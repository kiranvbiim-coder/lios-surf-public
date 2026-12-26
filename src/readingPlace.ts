/** Where somebody reads, as a letter: the first of the first line that is seen whole. It holds when the chat gets another width and every line breaks anew.
 *  WebKit, the engine of the app's window, does not keep a place by itself. */
interface Place { node: Text; at: number; /** Its distance from the box's upper edge. */ y: number; /** What it stands in, outwards: a wide table or program is built anew with its button, then its words are found again there. */ within: Element[]; text: string }

const letter = (node: Text, at: number): DOMRect | undefined => { const r = document.createRange(); r.setStart(node, at); r.setEnd(node, at + 1); return r.getClientRects()[0]; };

/** The first child that is still in sight. They stand one under the other: a long chat is not walked from its beginning. */
function inSight(part: Element, top: number): Element | undefined {
  const all = part.children;
  let from = 0, to = all.length;
  while (from < to) {
    let mid = (from + to) >> 1, at = mid;
    while (at < to && !all[at].getBoundingClientRect().height) at++; // what takes no room says nothing about where we are
    if (at === to) to = mid; else if (all[at].getBoundingClientRect().bottom > top) to = mid; else from = at + 1;
  }
  for (; from < all.length; from++) if (all[from].getBoundingClientRect().height > 1) return all[from];
  return undefined;
}

function placeIn(box: HTMLElement): Place | null {
  const top = box.getBoundingClientRect().top;
  let part: Element = box;
  for (let next = inSight(part, top); next; next = inSight(part, top)) part = next;
  const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); texts.currentNode = part;
  while (texts.nextNode()) {
    const node = texts.currentNode as Text, all = document.createRange(); all.selectNodeContents(node);
    const line = [...all.getClientRects()].find((r) => r.width > 1 && r.height > 1 && r.top >= top);
    if (!line) continue;
    let from = 0, to = node.length - 1;
    while (from < to) { const mid = (from + to) >> 1, r = letter(node, mid); if (r && r.top >= line.top - 1) to = mid; else from = mid + 1; }
    const first = letter(node, from);
    if (!first) continue;
    const within: Element[] = []; for (let e = node.parentElement; e && e !== box; e = e.parentElement) within.push(e);
    return { node, at: from, y: first.top - top, within, text: node.data };
  }
  return null;
}

/** The same words, in what is left of the parts they stood in. */
function again({ within, text }: Place): Text | null {
  const left = within.find((e) => e.isConnected); if (!left) return null;
  const texts = document.createTreeWalker(left, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if ((texts.currentNode as Text).data === text) return texts.currentNode as Text;
  return null;
}

export class ReadingPlace {
  private place: Place | null = null;
  /** The person has moved the box: this is where they read now. */
  note(box: HTMLElement): void { this.place = placeIn(box); }
  drop(): void { this.place = null; }
  /** Bring the line back to where it was. */
  restore(box: HTMLElement): void {
    const place = this.place; if (!place) return;
    if (!place.node.isConnected) { const node = again(place); if (!node) return; place.node = node; }
    const now = place.at < place.node.length ? letter(place.node, place.at) : undefined;
    if (now) box.scrollBy({ top: now.top - box.getBoundingClientRect().top - place.y, behavior: "instant" });
  }
}

/** So long after a new width the text still settles: a table that is now too wide gets its button, one after the other. */
export const SETTLES_MS = 600;

/** For a box whose newest line nobody follows (a chat that is only read): the line that is read stays where it is. Gives back how to end it. */
export function keepPlace(box: HTMLElement | null): (() => void) | undefined {
  if (!box) return undefined;
  const place = new ReadingPlace(), words = box.firstElementChild;
  let width = box.clientWidth, settles = 0;
  // What the browser does to the box while it gets its new width is not the person reading on.
  const moved = () => { if (box.clientWidth === width && performance.now() > settles) place.note(box); };
  const watch = new ResizeObserver(() => {
    if (box.clientWidth !== width) { width = box.clientWidth; settles = performance.now() + SETTLES_MS; }
    if (performance.now() < settles) place.restore(box);
  });
  watch.observe(box); if (words) watch.observe(words);
  box.addEventListener("scroll", moved, { passive: true });
  return () => { watch.disconnect(); box.removeEventListener("scroll", moved); };
}
