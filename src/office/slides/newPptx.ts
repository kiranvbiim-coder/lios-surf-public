import type PptxGenJS from "pptxgenjs";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { lines, type Slide } from "./model";

/**
 * A deck made here as a new PowerPoint file. Taken from the old app (LiOS Company, shared/deckPptx.ts, `writeDeckPptx` and its ivory masters), without brand kit,
 * charts, tables and the deliverable notice, which this screen does not make. Written with PptxGenJS (MIT).
 */

// Colours and fonts of the written file, not of the screen (shared/deliverableFile.ts).
const FILE = { ink: "170D09", text: "3B2F29", muted: "6B5D55", ivory: "FBF8F1", clay: "8A4B3A", clayTint: "F1DDD4", rule: "E8452C", heading: "Instrument Serif", body: "Inter", complexScript: "Nirmala UI" };

/** The first title slide is the cover, later title slides are section slides. */
const master = (slides: readonly Slide[], index: number) => slides[index]!.layout !== "title" ? "LIOS_CONTENT" : slides.findIndex((s) => s.layout === "title") === index ? "LIOS_TITLE" : "LIOS_SECTION";

export async function writeNewDeck(slides: readonly Slide[]): Promise<Uint8Array> {
  const donor: unknown = (await import("pptxgenjs")).default;
  const Presentation = (typeof donor === "function" ? donor : (donor as { default?: unknown } | null)?.default) as typeof PptxGenJS | undefined;
  if (typeof Presentation !== "function") throw new Error("The PowerPoint writer is not available.");
  const pptx = new Presentation();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "";
  pptx.company = "";
  pptx.theme = { headFontFace: FILE.heading, bodyFontFace: FILE.body };
  const placeholder = (name: "title" | "body", y: number, h: number, fontSize: number, color: string) => ({ placeholder: { options: {
    name, type: name, x: 0.8, y, w: 11.7, h, fontSize, fontFace: name === "title" ? FILE.heading : FILE.body, color,
  } as PptxGenJS.PlaceholderProps, text: "" } });
  const slideNumber = (color: string) => ({ x: 12.0, y: 7.05, w: 0.5, h: 0.3, fontSize: 9, color, fontFace: FILE.body, align: "right" as const });
  pptx.defineSlideMaster({ title: "LIOS_TITLE", background: { color: FILE.ivory }, objects: [
    { rect: { x: 0.8, y: 2.25, w: 1.5, h: 0.04, fill: { color: FILE.rule }, line: { color: FILE.rule, width: 0 } } },
    placeholder("title", 2.4, 1.6, 44, FILE.ink), placeholder("body", 4.1, 1.4, 18, FILE.muted),
  ] });
  pptx.defineSlideMaster({ title: "LIOS_SECTION", background: { color: FILE.clay }, objects: [placeholder("title", 2.6, 1.6, 40, FILE.ivory), placeholder("body", 4.3, 1.2, 16, FILE.clayTint)], slideNumber: slideNumber(FILE.clayTint) });
  pptx.defineSlideMaster({ title: "LIOS_CONTENT", background: { color: FILE.ivory }, objects: [placeholder("title", 0.45, 1, 28, FILE.ink), placeholder("body", 1.6, 5.3, 18, FILE.text)], slideNumber: slideNumber(FILE.muted) });
  slides.forEach((slide, index) => {
    const page = pptx.addSlide({ masterName: master(slides, index) });
    const title = slide.title.trim();
    if (title) page.addText(title, { placeholder: "title" });
    const body = slide.layout === "title" ? lines(slide.subtitle.split("\n")) : lines(slide.bullets);
    if (body.length) page.addText(body.map((text) => ({ text, options: { bullet: slide.layout !== "title", breakLine: true } })), { placeholder: "body" });
    if (slide.notes.trim()) page.addNotes(slide.notes);
  });
  const written = await pptx.write({ outputType: "uint8array", compression: true });
  if (!(written instanceof Uint8Array)) throw new Error("The PowerPoint writer did not return a file.");
  return finishPackage(written, slides.map((slide) => slide.layout === "title"));
}

/**
 * The writer only knows title and body placeholders; on title slides they become a centred title and a subtitle, so the file reads back as the same slide.
 * Every part also gets Office's font for Hindi, Tamil and other Indian scripts, so that they are shaped; Latin fonts are unchanged.
 */
function finishPackage(bytes: Uint8Array, titleSlides: readonly boolean[]): Uint8Array {
  const files = unzipSync(bytes);
  for (const [name, data] of Object.entries(files)) {
    if (!name.startsWith("ppt/") || !name.endsWith(".xml")) continue;
    let xml = strFromU8(data).replace(/<a:cs\b(?![^>]*\btypeface="\+m[nj]-cs")[^>]*\/>/g, `<a:cs typeface="${FILE.complexScript}"/>`);
    const slide = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name);
    if ((slide || name.startsWith("ppt/slideLayouts/slideLayout")) && (slide ? titleSlides[Number(slide[1]) - 1] : /name="LIOS_(TITLE|SECTION)"/.test(xml))) {
      xml = xml.replace(/(<p:ph\b[^>]*?\btype=")title"/g, "$1ctrTitle\"").replace(/(<p:ph\b[^>]*?\btype=")body"/g, "$1subTitle\"");
    }
    // Speaker notes arrive as one run; each line becomes a paragraph, so that the lines are still lines when the file is opened again.
    if (name.startsWith("ppt/notesSlides/")) xml = xml.replace(/<a:t>([^<]*)<\/a:t>/g, (_, text: string) => `<a:t>${text.split(/(?:\r|&#13;)?(?:\n|&#10;)/).join("</a:t></a:r></a:p><a:p><a:r><a:t>")}</a:t>`);
    files[name] = strToU8(xml);
  }
  return zipSync(files);
}
