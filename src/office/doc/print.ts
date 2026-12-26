// The document as one finished page for the system's print dialog, where it can be saved as a PDF (host.ts printPage). The editor's own schema writes the HTML, so
// a person's words can only ever be text in it.
import { DOMSerializer } from "@tiptap/pm/model";
import type { JSONContent } from "@tiptap/core";
import { schema } from "./openDoc";

const STYLE = "@page{margin:18mm}body{margin:0;font:11pt/1.6 -apple-system,'Segoe UI',sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}h1{font-size:20pt}h2{font-size:15pt}h3{font-size:12pt}h1,h2,h3{line-height:1.3;break-after:avoid}p{margin:0 0 8pt}li p{margin:0 0 2pt}blockquote{margin:0 0 8pt;padding-left:12pt;border-left:2pt solid}table{width:100%;border-collapse:collapse;table-layout:fixed;margin:0 0 10pt}td,th{border:1px solid;padding:4pt 6pt;text-align:left;vertical-align:top}td p,th p{margin:0}tr{break-inside:avoid}p:empty::after{content:'\\a0'}";

export function printHtml(title: string, blocks: readonly JSONContent[]): string {
  const holder = document.createElement("div"), name = document.createElement("title");
  name.textContent = title;
  holder.append(DOMSerializer.fromSchema(schema).serializeFragment(schema.nodeFromJSON({ type: "doc", content: [...blocks] }).content));
  return `<!doctype html><html><head><meta charset="utf-8">${name.outerHTML}<style>${STYLE}</style></head><body>${holder.innerHTML}</body></html>`;
}
