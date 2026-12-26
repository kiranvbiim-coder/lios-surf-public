// What a document can hold, as Tiptap extensions: Company's set-up (RichArtifactDocumentEditor.tsx) with tables, without its own
// undo, and without anything that repairs or adds content by itself.
import { Node, type Extensions } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { REMOTE } from "./bind.ts";
import { mended, onPaste, table } from "./tables.ts";

const SAFE = /^(https?:\/\/|mailto:)/i;
/** Longer ones hold a whole picture or worse, and would not fit into a change. A colleague's link can have anything for an address. */
const LINK_MAX = 8000;
export const safeLink = (url: unknown): url is string => typeof url === "string" && url.length <= LINK_MAX && SAFE.test(url.trim());

/** A part this version cannot show. It is only looked at: never written, and only deleted when the person deletes it. */
const Unshown = Node.create({
  name: "unshown", group: "block", atom: true, selectable: true,
  addAttributes() { return { text: { default: "", rendered: false } }; },
  parseHTML() { return []; },
  renderHTML({ node }) { return ["div", { class: "unshown", contenteditable: "false" }, ["b", {}, "This part can't be shown or changed in this version of LiOS."], ["p", {}, String(node.attrs.text)]]; },
});

/** Rows are evened out after the person's own edit, never when a colleague's change arrives: that would be signed as this person's. */
const QuietTable = Table.extend({
  addKeyboardShortcuts() {
    const keys = this.parent?.() ?? {}, { editor } = this;
    return { ...keys, Tab: () => editor.commands.goToNextCell() || (table.rowAfter(editor.state, editor.view.dispatch) && editor.commands.goToNextCell()) };
  },
  addProseMirrorPlugins() {
    return (this.parent?.() ?? []).map((p) => p.spec.appendTransaction ? new Plugin({ ...p.spec,
      props: { ...p.props, handlePaste(view, e, slice) { const paste = p.props.handlePaste; if (!paste) return false; return onPaste((state, dispatch) => Boolean((paste as (...a: unknown[]) => unknown).call(p, { state, dispatch } as typeof view, e, slice)), slice)(view.state, view.dispatch); } },
      appendTransaction: (trs, before, now) => (trs.some((t) => t.docChanged) && !trs.some((t) => t.getMeta(REMOTE)) ? mended(before.doc, now) : null) }) : p);
  },
});

export const extensions: Extensions = [
  StarterKit.configure({
    undoRedo: false, trailingNode: false, horizontalRule: false, codeBlock: false, heading: { levels: [1, 2, 3] },
    link: { openOnClick: false, autolink: false, linkOnPaste: false, isAllowedUri: safeLink, HTMLAttributes: { rel: "noopener noreferrer", target: "_blank" } },
  }),
  QuietTable.configure({ resizable: false }), TableRow, TableHeader, TableCell, Unshown,
];
