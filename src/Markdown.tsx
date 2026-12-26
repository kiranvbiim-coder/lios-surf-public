import { createContext, memo, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { newWords } from "./scene/newWords";
import { brand } from "./brand";
import { useCopy } from "./useCopy";
import { safeUrl, shownAddress } from "./safeLink";

// The model's output is untrusted and this window can reach the app. So: raw HTML is not enabled (no rehype-raw),
// links open only through an allow-listed command and show where they go, images are never fetched, and a text
// that is too large is shown unformatted rather than stalling the window.
const MAX_FORMATTED = 200_000;

/** Brand words for what is drawn, never for what is used. The text of the answer is branded node by node (words, inline code, code blocks);
 *  a link keeps its real address (what a click opens and what the hover shows) and a code block keeps its real text for "Copy". */
interface MdNode { type: string; value?: string; children?: MdNode[]; data?: { hProperties?: Record<string, string> } }
const BRANDED = new Set(["text", "inlineCode", "code"]);
function brandTree(node: MdNode) {
  if (BRANDED.has(node.type) && typeof node.value === "string") {
    const shown = brand(node.value);
    if (shown !== node.value && node.type === "code") node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-raw": node.value } };
    node.value = shown;
  }
  node.children?.forEach(brandTree);
}
const remarkBrand = () => (tree: MdNode) => brandTree(tree);

/** A line the AI ends is a line on the screen, as in other chats; Markdown alone would run "one per line" together into one paragraph. Only for what is written to the person: a file keeps Markdown's own rule. */
function keepLines(node: MdNode) {
  if (!node.children) return;
  node.children = node.children.flatMap((child): MdNode[] => {
    if (child.type !== "text" || !child.value?.includes("\n")) { keepLines(child); return [child]; }
    return child.value.split(/[ \t]*\n[ \t]*/).flatMap((value, i): MdNode[] => [...(i ? [{ type: "break" }] : []), ...(value ? [{ type: "text", value }] : [])]);
  });
}
const remarkLines = () => (tree: MdNode) => keepLines(tree);

export type OpenLink = (url: string) => void;

/** Shows a table or code that is wider than the chat on the right, where there is room. Given by the window; without it nothing offers to. */
export const OpenBeside = createContext<((what: { title: string; markdown: string }) => void) | null>(null);

/** What may be wider than the column: it moves inside itself, fades where more follows, and offers the right side. */
function Wide({ className, title, markdown, children }: { className: string; title: string; markdown: () => string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [wide, setWide] = useState(false), open = useContext(OpenBeside);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const look = () => setWide(el.scrollWidth > el.clientWidth + 1), watch = new ResizeObserver(look);
    look(); watch.observe(el); if (el.firstElementChild) watch.observe(el.firstElementChild);
    return () => watch.disconnect();
  }, []);
  return <><div ref={box} className={className} data-wide={wide || undefined} tabIndex={wide ? 0 : undefined} role={wide ? "region" : undefined} aria-label={wide ? title : undefined}>{children}</div>
    {wide && open && <button type="button" className="md-beside" onClick={() => open({ title, markdown: markdown() })}>Open on the right</button>}</>;
}

function CodeBlock({ children }: { children: ReactNode }) {
  const [copied, copy] = useCopy();
  const text = copyTextOf(children).replace(/\n$/, "");
  const shown = textOf(children).replace(/\n$/, "");
  return (
    <div className="codeblock">
      <button className="copy" aria-label="Copy code" onClick={() => copy(text)}>{copied ? "Copied" : "Copy"}</button>
      <Wide className="codewrap" title="Code" markdown={() => `\`\`\`\`\n${text}\n\`\`\`\``}><pre><code>{shown}</code></pre></Wide>
    </div>
  );
}

/** What "Copy" puts on the clipboard: the code as the model wrote it, not as it is drawn. */
export function copyTextOf(node: ReactNode): string {
  const props = (node as { props?: { children?: ReactNode; "data-raw"?: string } } | null)?.props;
  if (typeof props?.["data-raw"] === "string") return props["data-raw"];
  if (Array.isArray(node)) return node.map(copyTextOf).join("");
  return textOf(node);
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  const props = (node as { props?: { children?: ReactNode } }).props;
  return props ? textOf(props.children) : "";
}

const WRITING = [newWords], WRITTEN: never[] = [];
const OWN_RULE = [remarkGfm, remarkBrand], EACH_LINE = [remarkGfm, remarkLines, remarkBrand];
/** Drawn again only when its words change, and then in place: a new set of parts would make the page throw every table and code block away. */
export const Markdown = memo(function Markdown({ text, onLink, writing = false, lines = false }: { text: string; onLink: OpenLink; /** Where a line ends in the text it ends on the screen. */ lines?: boolean; /** The words that come last are lit. */ writing?: boolean }) {
  const words = useRef(text);
  words.current = text;
  // The same functions as long as the way to open a link is the same: new ones would build the whole text again with every word that comes.
  const components = useMemo((): Components => ({
    a: ({ href, children }) => {
      const url = safeUrl(href);
      if (!url) return <span>{children}</span>;
      return <a href={url} className="mdlink" title={shownAddress(url)} onClick={(e) => { e.preventDefault(); onLink(url); }}>{children}</a>;
    },
    img: ({ alt }) => <span className="blocked-image" title="Pictures from the web are not loaded">{alt ? `[picture not shown: ${alt}]` : "[picture not shown]"}</span>,
    pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    table: ({ children, node }) => <Wide className="tablewrap" title="Table" markdown={() => words.current.slice(node?.position?.start.offset ?? 0, node?.position?.end.offset ?? 0)}><table>{children}</table></Wide>,
  }), [onLink]);
  if (text.length > MAX_FORMATTED) return <div className="md"><p style={{ whiteSpace: "pre-wrap" }}>{brand(text)}</p></div>;
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={lines ? EACH_LINE : OWN_RULE} rehypePlugins={writing ? WRITING : WRITTEN} components={components} urlTransform={(u) => safeUrl(u) ?? ""}>{text}</ReactMarkdown>
    </div>
  );
});
