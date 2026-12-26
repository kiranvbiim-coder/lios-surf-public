// What comes from Word and Google Docs, made plain before the editor reads it. The editor's own list of known parts drops the rest
// (scripts, styles, pictures); this only saves what would otherwise be lost: Word writes lists as paragraphs with a number in them.
import { safeLink } from "./schema.ts";

const LEVEL = /mso-list:\s*l(\d+)\s+level(\d+)/i;

/** Half an emoji becomes "�" here, for the person too; Yjs would send others exactly that, and the documents would differ. */
export const whole = (s: string) => s.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "\uFFFD");

export function plainHtml(html: string): string {
  const doc = new DOMParser().parseFromString(whole(html).replace(/<!--\[if !supportLists\]-->([\s\S]*?)<!--\[endif\]-->/gi, '<s data-mark="1">$1</s>').replace(/<!--[\s\S]*?-->/g, ""), "text/html");
  doc.querySelectorAll("style,script,meta,link,title,xml").forEach((x) => x.remove());
  for (const x of [...doc.body.querySelectorAll("*")]) if (x.tagName.includes(":")) { if (x.textContent!.trim()) x.replaceWith(...x.childNodes); else x.remove(); } // Word's own tags
  for (const p of doc.querySelectorAll<HTMLElement>("p.MsoTitle")) rename(p, "h1");
  for (const h of doc.querySelectorAll<HTMLElement>("h4,h5,h6")) rename(h, "h3");
  // Google Docs wraps everything in one <b style="font-weight:normal">.
  for (const b of doc.querySelectorAll<HTMLElement>("b,strong")) if (/^(normal|400)$/.test(b.style.fontWeight)) b.replaceWith(...b.childNodes);
  for (const a of doc.querySelectorAll("a")) if (!safeLink(a.getAttribute("href"))) a.replaceWith(...a.childNodes); else for (const k of a.getAttributeNames()) if (k !== "href") a.removeAttribute(k); // where it opens and how it looks is not the other page's to say
  // Word's lists: neighbours with a list style become one list, with the levels inside each other.
  let open: { list: HTMLElement; level: number }[] = [], before: Element | null = null, which = "";
  for (const p of [...doc.querySelectorAll<HTMLElement>("p")]) {
    const found = LEVEL.exec(p.getAttribute("style") ?? "");
    if (!found) continue;
    const mark = p.querySelector("[data-mark]"), level = Math.min(Number(found[2]), 9), tag = /^\s*(\d+|[a-z]{1,4})[.)]/i.test(mark?.textContent ?? "") ? "ol" : "ul";
    mark?.remove();
    if (before !== p.previousElementSibling || !before || which !== found[1]) open = [];
    which = found[1]!;
    while (open.length && (open[open.length - 1]!.level > level || (open[open.length - 1]!.level === level && open[open.length - 1]!.list.localName !== tag))) open.pop();
    if (!open.length || open[open.length - 1]!.level < level) {
      const list = doc.createElement(tag), up = open[open.length - 1];
      if (up?.list.lastElementChild) up.list.lastElementChild.append(list); else p.before(list);
      open.push({ list, level });
    }
    const li = doc.createElement("li"), inner = doc.createElement("p");
    inner.append(...p.childNodes); li.append(inner); open[open.length - 1]!.list.append(li); p.remove();
    before = open[0]!.list;
  }
  doc.querySelectorAll("[data-mark]").forEach((x) => x.replaceWith(...x.childNodes));
  return doc.body.innerHTML;
}
function rename(x: HTMLElement, tag: string): void { const n = x.ownerDocument.createElement(tag); n.append(...x.childNodes); x.replaceWith(n); }
