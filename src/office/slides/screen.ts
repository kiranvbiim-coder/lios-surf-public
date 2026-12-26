import type { Screen } from "../../screens/contract";
import { deleteSlide, insertSlide, readForAi, readSlideForAi, reorderSlide, replaceText, setSlide, slidesOf, type OpenDeck } from "./deck";

/** What the AI is told about open slides and what it may do there (screens/contract.ts). Saving stays the person's press. */
const SLIDE = { type: "number" as const, description: "The slide's number, as you last read it." };
const TEXT = {
  title: { type: "string" as const, description: "The heading." },
  subtitle: { type: "string" as const, description: "Under the heading, on a title slide." },
  bullets: { type: "array" as const, items: { type: "string" }, description: "The lines of the slide, all of them: this replaces the old lines." },
  notes: { type: "string" as const, description: "Speaker notes; not shown while presenting." },
};

/** `show` goes to a slide in the window; `present` starts presenting from it. */
export const slidesScreen = (id: string, title: string, deck: OpenDeck, show: (slideId: string) => void, present: (from: number) => void): Screen => {
  const place = (number: unknown) => {
    const slide = slidesOf(deck)[Number(number) - 1];
    if (!slide) throw new Error(`There is no slide ${String(number)}.`);
    return { slide, at: Number(number) - 1 };
  };
  return {
    id, title,
    get file() { return deck.file?.key; },
    read: async () => readForAi(deck),
    actions: [
      { name: "set_slide", label: "Change a slide", description: "Writes the given parts of one slide. A part the person changed since your last read is left alone and named.", inputs: { slide: SLIDE, ...TEXT }, required: ["slide"], changes: true, undo: true, run: async (input, by) => setSlide(deck, input.slide, input, by) },
      { name: "add_slide", label: "Add a slide", description: "Adds a slide after the given one (0: first; left out: at the end).", inputs: { after: { type: "number", description: "A slide number as you last read it, or 0." }, layout: { type: "string", enum: ["title", "bullets"], description: "bullets when left out." }, ...TEXT }, required: [], changes: true, undo: true, run: async (input) => insertSlide(deck, input) },
      { name: "delete_slide", label: "Delete a slide", description: "Takes one slide out of the deck.", inputs: { slide: SLIDE }, required: ["slide"], changes: true, undo: true, run: async (input) => deleteSlide(deck, input.slide) },
      { name: "move_slide", label: "Move a slide", description: "Puts a slide in another place.", inputs: { slide: SLIDE, to: { type: "number", description: "The new place, counted from 1." } }, required: ["slide", "to"], changes: true, undo: true, run: async (input) => reorderSlide(deck, input.slide, input.to) },
      { name: "replace_text", label: "Replace text", description: "Replaces every place in the deck where the text stands by itself (not inside a longer number or word), in titles, subtitles, lines and notes.", inputs: { from: { type: "string", description: "What to find, exactly." }, to: { type: "string", description: "What to put there." } }, required: ["from", "to"], changes: true, undo: true, run: async (input) => replaceText(deck, input.from, input.to) },
      { name: "read_slide", label: "Read a slide", description: "Reads one slide whole.", inputs: { slide: SLIDE }, required: ["slide"], changes: false, undo: false, run: async (input) => ({ said: readSlideForAi(deck, input.slide) }) },
      { name: "show_slide", label: "Show a slide", description: "Brings a slide into view.", inputs: { slide: SLIDE }, required: ["slide"], changes: false, undo: false, run: async (input) => { const { slide, at } = place(input.slide); show(slide.id); return { said: `Slide ${at + 1} is in view.` }; } },
      { name: "present", label: "Present", description: "Shows the slides one at a time over the whole screen, from the given one. The person leaves with Esc.", inputs: { slide: SLIDE }, required: [], changes: false, undo: false, run: async (input) => { const at = input.slide === undefined ? 0 : place(input.slide).at; present(at); return { said: "Presenting." }; } },
    ],
  };
};
