/** A deck as the slides screen edits it: the words. Everything else of a .pptx (design, pictures, tables, charts, animations) stays in the file and is only shown. */
export interface Slide {
  id: string;
  layout: "title" | "bullets";
  title: string;
  /** Under the title of a title slide. */
  subtitle: string;
  bullets: string[];
  /** Speaker notes. */
  notes: string;
}
export type TextField = "title" | "subtitle" | "bullets" | "notes";

/** What a slide of the file holds beside the words; never edited here, never dropped on saving. */
export interface Extras { pictures: string[]; tables: string[][][]; others: string[]; /** Marked hidden in the file: not presented. */ hidden?: boolean }
export const noExtras = (): Extras => ({ pictures: [], tables: [], others: [] });

/** Lines with something on them, as they go into the file. */
export const lines = (values: readonly string[]) => values.map((v) => v.trim()).filter(Boolean);
