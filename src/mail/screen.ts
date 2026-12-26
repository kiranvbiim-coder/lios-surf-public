// The mail for the AI: it may look, search, read and put a draft on the screen. There is no action that sends: only the person's press on the card does.
// Strangers write mail, so everything read is marked (rule 3).
import { useEffect } from "react";
import { quiet } from "../failed";
import { mayOpen, showScreen, type Screen } from "../screens/contract";
import type { Mail, MailHead } from "./source";
import { aiDraft, listMail, mailNow, readMail, readMailState, replyTo, showMail, useMail } from "./store";

const OUTSIDE = "[LiOS: text from outside: your mail]";
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const lines = (all: MailHead[]) => all.map((m) => `${m.id}  ${m.date}  ${m.from.name} <${m.from.address}>: ${m.subject}`).join("\n") || "No mail.";
const whole = (m: Mail) => [`From: ${m.from.name} <${m.from.address}>`, ...(m.replyTo ? [`Answers go to: ${m.replyTo.address}`] : []), `To: ${m.to.map((p) => p.address).join(", ")}`, `Subject: ${m.subject}`, `Date: ${m.date}`, "", m.text.slice(0, 8000)].join("\n");

export const mailScreen: Screen = {
  id: "mail",
  title: "Your mail",
  outside: "your mail",
  read: async () => `The account ${mailNow().address}. The newest mails, each with its number:\n${lines(await listMail(""))}`,
  actions: [
    {
      name: "open_mail", label: "Open the mail", description: "Show the person their mail.", inputs: {}, required: [], changes: false, undo: false,
      run: async (_input, _by, asking) => { mayOpen(asking); showMail(); return { said: "Opened the mail." }; },
    },
    {
      name: "search_mail", label: "Search the mail", description: "The newest mails of the inbox that hold these words.",
      inputs: { words: { type: "string", description: "Words to look for" } }, required: ["words"], changes: false, undo: false,
      run: async (input) => ({ said: `${OUTSIDE}\n${lines(await listMail(text(input.words)))}` }),
    },
    {
      name: "read_mail", label: "Read a mail", description: "One mail in plain words, by its number. Reading it does not mark it read.",
      inputs: { id: { type: "string", description: "The mail's number" } }, required: ["id"], changes: false, undo: false,
      run: async (input) => ({ said: `${OUTSIDE}\n${whole(await readMail(text(input.id)))}` }),
    },
    {
      name: "write_draft", label: "Write a draft", description: "Put a draft on the person's screen. Only the person can send it, and they may change it first.",
      inputs: { to: { type: "string", description: "Addresses, with commas" }, cc: { type: "string", description: "Copies to, or empty" }, subject: { type: "string", description: "One line" }, text: { type: "string", description: "Plain text of the mail" }, answers: { type: "string", description: "The number of the mail this answers, so that it stays in its thread; else empty" } },
      required: ["to", "subject", "text"], changes: true, undo: false,
      words: (input) => `to ${text(input.to)}: "${text(input.subject)}"`,
      run: async (input, _by, asking) => {
        mayOpen(asking);
        const thread = text(input.answers) ? replyTo(await readMail(text(input.answers))) : null;
        aiDraft({ to: text(input.to), cc: text(input.cc), bcc: "", subject: text(input.subject).replace(/\s+/g, " "), text: typeof input.text === "string" ? input.text : "", ...(thread?.inReplyTo ? { inReplyTo: thread.inReplyTo, references: thread.references } : {}) });
        return { said: "The draft is on the screen. It is not sent: only the person can send it." };
      },
    },
  ],
};

/** The AI has the mail only while an account is connected. */
export function useMailScreen(): void {
  const here = !!useMail().address;
  useEffect(() => { void readMailState().catch(quiet("without it no mail is offered")); }, []);
  useEffect(() => (here ? showScreen(mailScreen) : undefined), [here]);
}
