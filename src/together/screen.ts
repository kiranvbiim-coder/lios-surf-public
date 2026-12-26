// The team for the AI (screen contract). Everything in it was written by other people, so what it reads is marked (rule 3). Sending asks the person every
// time; sharing and inviting stay theirs: the AI only opens the place where they do it.
import { useEffect } from "react";
import { draftsOf } from "../../team/ui/drafts.ts";
import { mayOpen, showScreen, type Screen } from "../screens/contract";
import { useTogether, type Together } from "../share/together";

/** The line the host's check of each step looks for (before-tool.js). */
const OUTSIDE = "[LiOS: text from outside: your team]";
const MOST_MESSAGES = 30, MOST_TEXT = 500;

export type TeamPlace = "messages" | "documents" | "tasks" | "people";
export interface TeamAt { /** Null: not in a team. */ now: () => Together | null; open: (tab: TeamPlace, document?: string) => void }

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function teamScreen(at: TeamAt): Screen {
  const team = () => {
    const now = at.now();
    if (!now) throw new Error("This computer is not in a team now.");
    return now;
  };
  const room = (value: unknown) => {
    const rooms = team().source.rooms(), id = text(value), found = Array.isArray(rooms) ? rooms.find((r) => r.id === id || r.name === id) : undefined;
    if (!found) throw new Error("There is no conversation with this id or name. Read the screens again.");
    return found;
  };
  const conversation = { type: "string", description: "The conversation's id or name, as read" } as const;
  const words = { type: "string", description: "The message" } as const;
  return {
    id: "team",
    title: "Your team",
    outside: "your team",
    read: async () => {
      const { source } = team(), rooms = source.rooms(), tasks = source.tasks(), docs = team().docs.documents?.() ?? "loading";
      const lines = [`People: ${source.people().filter((p) => !p.removed).map((p) => p.name).join(", ")}`];
      lines.push(Array.isArray(rooms) ? `Conversations:\n${rooms.map((r) => `- id ${r.id}: ${r.name}${r.unread ? `, ${r.unread} unread` : ""}`).join("\n")}` : "Conversations are not here yet.");
      if (Array.isArray(docs) && docs.length) lines.push(`Shared documents:\n${docs.map((d) => `- id ${d.id}: ${d.title}`).join("\n")}`);
      if (Array.isArray(tasks) && tasks.length) lines.push(`Open tasks:\n${tasks.filter((t) => t.status !== "done").map((t) => `- ${t.title}${t.due ? `, due ${t.due}` : ""}`).join("\n")}`);
      return lines.join("\n");
    },
    actions: [
      {
        name: "open_team", label: "Open your team", description: "Show the person their team: messages, documents, tasks or people (where they invite and share). With `document`, that shared document.",
        inputs: { place: { type: "string", description: "Which part", enum: ["messages", "documents", "tasks", "people"] }, document: { type: "string", description: "A shared document's id, as read" } },
        required: ["place"], changes: false, undo: false,
        run: async (input, _by, asking) => {
          mayOpen(asking);
          team();
          const place = (["messages", "documents", "tasks", "people"] as const).find((p) => p === input.place);
          if (!place) throw new Error("The place is messages, documents, tasks or people.");
          at.open(place, text(input.document) || undefined);
          return { said: `Opened your team: ${place}.` };
        },
      },
      {
        name: "read_conversation", label: "Read a conversation", description: "The newest messages of one conversation.",
        inputs: { conversation }, required: ["conversation"], changes: false, undo: false,
        run: async (input) => {
          const found = room(input.conversation), { source } = team();
          // The messages are fetched at the first asking.
          let view = source.room(found.id);
          for (let tries = 0; tries < 20 && view === "loading"; tries++) { await new Promise((later) => setTimeout(later, 250)); view = source.room(found.id); }
          if (typeof view !== "object" || !("messages" in view)) throw new Error("The conversation could not be read just now.");
          const names = new Map(source.people().map((p) => [p.id, p.name]));
          const said = view.messages.filter((m) => !m.deleted).slice(-MOST_MESSAGES).map((m) => `${names.get(m.from) ?? "Someone"}${m.ai_for ? "'s AI" : ""}: ${m.text.slice(0, MOST_TEXT)}`);
          return { said: `${OUTSIDE}\n${found.name}:\n${said.join("\n") || "Nothing was said yet."}` };
        },
      },
      {
        name: "draft_message", label: "Draft a message", description: "Put words into the box of a conversation, for the person to read and send. Nothing leaves.",
        inputs: { conversation, words }, required: ["conversation", "words"], changes: true, undo: true,
        run: async (input) => {
          const found = room(input.conversation), body = text(input.words), drafts = draftsOf(team().source);
          if (!body) throw new Error("There are no words to draft.");
          const before = drafts.get(found.id).text, after = before ? `${before}\n${body}` : body;
          drafts.set(found.id, { text: after });
          return { said: `The words are in the box of ${found.name}. Not sent.`, undo: async () => {
            if (drafts.get(found.id).text !== after) return "The box was changed or sent since then.";
            drafts.set(found.id, { text: before });
            return null;
          } };
        },
      },
      {
        name: "send_message", label: "Send a message", description: "Send a message to a conversation of the team.",
        // The card names the conversation and who is in it, as the team keeps them.
        words: (input) => {
          const rooms = at.now()?.source.rooms(), found = Array.isArray(rooms) ? rooms.find((r) => r.id === text(input.conversation) || r.name === text(input.conversation)) : undefined;
          if (!found) return undefined;
          const names = new Map(at.now()!.source.people().map((p) => [p.id, p.name]));
          return `To ${found.name} (${found.people.map((p) => names.get(p) ?? "someone").join(", ")}): ${text(input.words)}`;
        },
        inputs: { conversation, words }, required: ["conversation", "words"], changes: true, undo: false, asks: "send",
        run: async (input) => {
          const found = room(input.conversation), body = text(input.words);
          if (!body) throw new Error("There are no words to send.");
          await team().source.send(found.id, { text: body, mentions: [], files: [] });
          return { said: `Sent to ${found.name}.` };
        },
      },
    ],
  };
}

export function useTeamScreen(open: TeamAt["open"], now: TeamAt["now"]): void {
  const here = useTogether() !== null;
  useEffect(() => (here ? showScreen(teamScreen({ now, open })) : undefined), [here, now, open]);
}
