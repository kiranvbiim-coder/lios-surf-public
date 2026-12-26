import { lines, type Extras, type Slide } from "./model";

const safe = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] ?? c);

/** The deck as a page to print: one slide on each sheet, the words with their pictures and tables. The file's own design is not drawn. */
export function printHtml(title: string, slides: readonly Slide[], extras: (id: string) => Extras): string {
  const body = slides.filter((slide) => !extras(slide.id).hidden).map((slide) => {
    const more = extras(slide.id), bullets = lines(slide.bullets);
    return [
      `<section><h1>${safe(slide.title)}</h1>`,
      slide.layout === "title" ? `<p>${safe(slide.subtitle)}</p>` : bullets.length ? `<ul>${bullets.map((line) => `<li>${safe(line)}</li>`).join("")}</ul>` : "",
      ...more.pictures.filter((src) => src.startsWith("data:")).map((src) => `<img src="${safe(src)}" alt="">`),
      ...more.tables.map((rows) => `<table>${rows.map((row) => `<tr>${row.map((cell) => `<td>${safe(cell)}</td>`).join("")}</tr>`).join("")}</table>`),
      ...more.others.map((what) => `<p><em>${safe(what)} (not drawn here)</em></p>`),
      "</section>",
    ].join("");
  });
  return `<!doctype html><meta charset="utf-8"><title>${safe(title)}</title><style>@page{size:landscape}body{font:18px/1.45 system-ui,sans-serif}section{break-after:page;padding:8mm}section:last-child{break-after:auto}h1{font-size:34px}img{max-width:100%;max-height:90mm}table{border-collapse:collapse}td{border:1px solid;padding:4px 10px}</style>${body.join("")}`;
}
