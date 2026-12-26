import type { Screen } from "../../screens/contract";
import type { OpenDoc } from "./openDoc";

/** What the AI is told about an open document and what it may do there (screens/contract.ts). */
const text = (value: unknown) => (value === undefined || value === null ? "" : String(value));

export const docScreen = (id: string, open: OpenDoc): Screen => ({
  id,
  // The file's name, also after "Save as".
  get title() { return open.name; },
  get file() { return open.file?.key; },
  read: async () => open.readForAi(),
  actions: [
    {
      name: "change_text", label: "Change words", changes: true, undo: true, required: ["paragraph", "text"],
      description: "Writes a paragraph, heading, list line or table cell anew. Give its whole new text; what you keep the same keeps its formatting. Words the person changed since your last read are left alone.",
      inputs: { paragraph: { type: "string", description: "Its name in the reading, for example \"p3\"." }, text: { type: "string", description: "The whole new text of that paragraph. A line break stays inside it." } },
      run: async (input, by) => open.changeText(text(input.paragraph), text(input.text), by),
    },
    {
      name: "add_text", label: "Add text", changes: true, undo: true, required: ["text"],
      description: "Adds new parts. The text may be Markdown: # headings, - bullet lists, 1. numbered lists, > quotes, | tables |, **bold**, *italic*.",
      inputs: { text: { type: "string", description: "What to add." }, after: { type: "string", description: "A paragraph's name such as \"p3\", or \"start\" or \"end\". Left out: at the end." } },
      run: async (input, by) => open.addText(text(input.after), text(input.text), by),
    },
    {
      name: "replace_text", label: "Replace words", changes: true, undo: true, required: ["from", "to"],
      description: "Replaces every place where `from` stands as a whole, not inside a longer word or number.",
      inputs: { from: { type: "string", description: "The words or number as they stand now." }, to: { type: "string", description: "What stands there afterwards." } },
      run: async (input, by) => open.replaceText(text(input.from), text(input.to), by),
    },
    {
      name: "read_part", label: "Read more", changes: false, undo: false, required: ["from"],
      description: "Shows a part of the document the short reading left out. A paragraph must have been shown to you before you may change it.",
      inputs: { from: { type: "string", description: "The first paragraph to show, for example \"p80\"." } },
      run: async (input) => ({ said: open.readForAi(text(input.from)) }),
    },
  ],
});
