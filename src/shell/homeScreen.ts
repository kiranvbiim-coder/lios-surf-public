// Home as the AI reaches it (the screen contract): what is listed, and the ways into every part, by the same functions the buttons and the search call.
import { openOffice } from "../office/open";
import { mayOpen, type Screen } from "../screens/contract";

const NEW = { sheet: "sheet", document: "doc", presentation: "slides" } as const;
const KINDS: [RegExp, string][] = [[/\.(xlsx|csv)$/i, "sheet"], [/\.(docx|md)$/i, "doc"], [/\.pptx$/i, "slides"]];
/** An open sheet or document with unsaved work asks the person first, as for a button. */
const SOON = " Read the screens again to see it; where something is unsaved the person is asked first.";

/** `lines`: what Home lists, without contents. */
export const homeScreen = (lines: () => string[]): Screen => ({
  id: "home",
  title: "Home: the work, and the way to every part",
  read: async () => `${lines().join("\n") || "No work is listed."}\nTo work in a sheet, document or presentation, open it with an action here; other parts are opened through the screen \"lios\" (find, then do). Their own screens and actions then appear.`,
  actions: [
    {
      name: "open_file", label: "Open a file", changes: false, undo: false, required: ["path"],
      description: "Opens a sheet (xlsx, csv), document (docx, md) or presentation (pptx) of this chat's folder in LiOS, so that you can read and change it on its screen.",
      inputs: { path: { type: "string", description: "The file, relative to the folder of this chat." } },
      run: async (input, _by, asking) => {
        const path = String(input.path ?? "").trim(), kind = KINDS.find(([end]) => end.test(path))?.[1], { projectId } = mayOpen(asking);
        if (!projectId) throw new Error("This chat has no folder.");
        if (!kind) throw new Error("Only xlsx, csv, docx, md and pptx files open here.");
        openOffice({ kind, from: "file", file: { projectId, path } });
        return { said: `${path} is opening.${SOON}` };
      },
    },
    {
      name: "new_file", label: "Start a new file", changes: false, undo: false, required: ["kind"],
      description: "Opens an empty sheet, document or presentation. Nothing is written to disk until the person saves.",
      inputs: { kind: { type: "string", enum: Object.keys(NEW), description: "What to start." } },
      run: async (input, _by, asking) => {
        mayOpen(asking);
        const kind = NEW[input.kind as keyof typeof NEW];
        if (!kind) throw new Error("Say sheet, document or presentation.");
        openOffice({ kind, from: "new" });
        return { said: `A new ${String(input.kind)} is opening.${SOON}` };
      },
    },
  ],
});
