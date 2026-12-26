import { quiet, tell } from "./failed";
import { Icon } from "./icons";
import { behindAt } from "./mentions";
import { useDevView } from "./devView";
import { rankCommandsPage, SKILL_SPACE } from "./rank";
import { SlashMenu } from "./SlashMenu";
import { buildWhole } from "./Transcript";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { composing } from "./composing";
import { useWish, wish } from "./shell/wish";
import { allCommands, type AppAction } from "./appCommands";
import { ux } from "./uxText";
import { mayBeSecret, whereTo } from "./typed";
import { engineCommand, suggestNext, gitStatus, onceAnswered, taskList, setThinkingLevel, listCommands, listModels, listProjects, listProjectSessions, sessionView, settingOverrides, type Attachment, type CommandChoice, type SessionView } from "./ipc";
import { Modal } from "./Modal";
import { flushDrafts, isCommand, keepPictures, loadDraft, movePictures, onGivenBack, picturesOf, saveDraft, turnedTo } from "./drafts";
import { sentMessages, withSent } from "./sentMessages";
import { Suggested, guessKey, useSuggests } from "./Suggested";
import { guess } from "./wordGuess";
import { learn, learnt } from "./learnt";
import { useNextSuggests } from "./nextMessage";
import { boxState, nextThinkingLevel, placeholder as placeholderText, shouldOpenChat, shouldTakeFocus, withIdea } from "./composerLogic";
import { vimKey, vimStart, type Vim } from "./vim";
import { roundButton } from "./scrollLogic";
import { chosenModel, composerKeyAction, newestQueued, previousModel, type QuickModel } from "./composerKeys";
import { insertMentions } from "./attachLogic";
import { fitPicture } from "./fitPicture";
import { open as chooseFiles } from "./dialog";

const MAX_IMAGES = 4;
/** So much is also shown again when the chat is opened (`MAX_IMAGE_BASE64` of the host). */
const MAX_IMAGE_BYTES = 4_400_000;

interface Props {
  /** Words for the box. `add`: what the person had begun to write stays above them. */
  prefill?: { text: string; n: number; add?: boolean; /** The ideas offered to try: one of them, untouched, gives way to the next. */ ideas?: ReadonlySet<string> } | null;
  /** Changes when the engine's slash commands did. */
  commandsVersion?: number;
  /** The chat this text is for: each keeps its own unsent words. */
  draftKey: string;
  /** When this chat was begun as a new one: the key its box had until its first message. */
  bornFrom: string | null;
  projectId?: string | null;
  view?: SessionView | null;
  onChanged?: () => void;
  ready: boolean;
  busy: boolean;
  /** True while a chat is being opened. */
  starting?: boolean;
  /** Set when typing may open a new chat (a project exists but no chat is open). */
  onOpenChat?: () => void;
  onSend: (message: string, images: Attachment[]) => void;
  /** Set while the chat is being opened: the message waits and goes to that chat. */
  onEarly?: (message: string) => void;
  /** One waits already. */
  waits?: boolean;
  /** F5 and Alt+R. */ onRetry: () => void;
  onQueue: (message: string, mode: "steer" | "followUp", images: Attachment[]) => void;
  onStop: () => void;
  onProblem: (message: string) => void;
  /** A command typed with `!`, `!!`, `$` or `$$` at the start: the window shows it as a command block. */
  /** `/wt` and `/move`: this chat goes on in another folder. */
  onMove: (to: { branch?: string; folder?: string }) => void;
  /** A job in a copy of this chat. Why it cannot begin now, or null: it is begun. */ onBeside: (words: string) => string | null;
  onShell: (run: { command: string; shown: string; python: boolean; hidden: boolean }) => void;
  onAppCommand: (name: string, action: AppAction) => void;
  /** `/export` or `/share` was typed; `place` is what followed it. */
  onExport: (typed: { name: "export" | "share"; place: string }) => void;
  /** Set when the voice feature is available: a button and the text it produced. */
  /** What stands between + and Send: the model, how much it thinks, what it may do, more. */ under?: React.ReactNode;
  /** The next message, suggested after an answer. */ next?: string;
  voice?: (api: { insert: (text: string) => void; disabled: boolean }) => React.ReactNode;
}

/** One row of whichever suggestion list is open (commands, files, models, chats, quick actions). */
interface Item { key: string; label: string; hint?: string | null; desc?: string | null; run: () => void }
const HASH_ACTIONS: { id: string; label: string; desc: string }[] = [
  { id: "copy-line", label: "copy-line", desc: "Copy this line" }, { id: "copy", label: "copy", desc: "Copy the whole message" },
  { id: "clear", label: "clear", desc: "Clear the message" }, { id: "undo", label: "undo", desc: "Bring back the message you sent last" },
  { id: "start", label: "start", desc: "Jump to the start" }, { id: "end", label: "end", desc: "Jump to the end" },
];

/** The message box: text, images, suggestions for / @ ^ #, history, a bigger editor, optional Vim keys, and steering while the AI works. */
export function Composer({ next, ready, busy, starting = false, onOpenChat, onSend, onEarly, waits = false, onQueue, onStop, onRetry, onProblem, onMove, onBeside, onShell, onAppCommand, onExport, prefill, commandsVersion, draftKey, bornFrom, projectId, onChanged, view, voice, under}: Props) {
  const dev = useDevView();
  // The words and the chat they are for change together, so a text is never kept under another chat.
  const [words, setWords] = useState(() => ({ chat: draftKey, text: loadDraft(draftKey) }));
  const draft = words.text;
  const setDraft = (next: string | ((now: string) => string)) => setWords((w) => ({ ...w, text: typeof next === "string" ? next : next(w.text) }));
  useLayoutEffect(() => {
    setWords((w) => turnedTo(w, draftKey, bornFrom));
    if (words.chat !== draftKey && words.chat === bornFrom) { saveDraft(bornFrom, ""); movePictures(bornFrom, draftKey); } // its words and pictures went along
    setPics({ chat: draftKey, list: picturesOf(draftKey) });
    flushDrafts();
  }, [draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => onGivenBack((chat, text) => { setWords((w) => (w.chat === chat ? { chat, text } : w)); setPics((p) => (p.chat === chat ? { chat, list: picturesOf(chat) } : p)); }), []);
  useEffect(() => saveDraft(words.chat, mayBeSecret(words.text) ? "" : words.text), [words]);
  // Pictures belong to the chat they were added to, like the words (`picturesOf` holds them).
  const [pics, setPics] = useState(() => ({ chat: draftKey, list: picturesOf(draftKey) }));
  const images = pics.list;
  const setImages = (chat: string, list: Attachment[]) => { keepPictures(chat, list); setPics((p) => (p.chat === chat ? { chat, list } : p)); };
  const [commands, setCommands] = useState<CommandChoice[]>([]);
  /** The engine has said which commands it has. */
  const [listed, setListed] = useState(false);
  /** The engine's own slash commands. Fetched and listed for everyone. */
  const [highlight, setHighlight] = useState(0);
  const file = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState(0);
  const [found, setFound] = useState<{ key: string; label: string; desc?: string; insert: string }[]>([]);
  const [searching, setSearching] = useState<string | null>(null);
  const [big, setBig] = useState<string | null>(null);
  const [vim, setVim] = useState<Vim | null>(null);
  const lastEsc = useRef(0);
  const history = useRef<string[]>(sentMessages());
  const recall = useRef(-1);
  // What came of a deleted chat is forgotten here too.
  useEffect(() => { const read = () => { history.current = sentMessages(); recall.current = -1; }; window.addEventListener("lios-sent", read); return () => window.removeEventListener("lios-sent", read); }, []);
  /** An input method is putting letters together: nothing is offered meanwhile. */
  const [puts, setPuts] = useState(false), [away, setAway] = useState<string | null>(null), offers = useSuggests();
  const cache = useRef<{ models?: { provider: string; id: string; name: string }[] }>({});
  const own = useRef<string[]>(learnt()), pasted = useRef<string[]>([]);
  useEffect(() => { const read = () => { own.current = learnt(); }; window.addEventListener("lios-learnt", read); return () => window.removeEventListener("lios-learnt", read); }, []);
  const remember = (m: string) => { history.current = withSent(history.current, m); recall.current = -1; if (offers) void learn(m, pasted.current); pasted.current = []; };
  useEffect(() => { if (prefill) setDraft((had) => (prefill.add ? withIdea(had, prefill.text, prefill.ideas) : prefill.text)); }, [prefill]);
  // Vim keys, when the setting is on.
  useEffect(() => {
    const read = () => void settingOverrides().then((o) => setVim((cur) => (o["tui.vimMode"] === true ? cur ?? vimStart() : null)), quiet("typing works the usual way"));
    read(); window.addEventListener("lios-settings", read);
    return () => window.removeEventListener("lios-settings", read);
  }, []);

  useEffect(() => {
    if (ready || busy) void listCommands().then((c) => { setCommands(allCommands(c)); setListed(true); }, () => { setCommands(allCommands([])); setListed(true); });
    else { setCommands(allCommands([])); setListed(false); }
  }, [ready, busy, dev, commandsVersion]);

  const before = draft.slice(0, caret);
  const typingCommand = draft.startsWith("/") && !/\s/.test(draft);
  const page = useMemo(() => (typingCommand ? rankCommandsPage(commands, draft.slice(1)) : { items: [], more: 0 }), [typingCommand, draft, commands]);
  const matches = page.items;
  const mention = useMemo(() => (typingCommand ? null : /(^|\s)([@^])([^\s]*)$/.exec(before)), [typingCommand, before]);
  const hash = useMemo(() => (typingCommand || mention ? null : /(^|\s)#([a-z-]*)$/.exec(before)), [typingCommand, mention, before]);
  const kind = !mention ? null : mention[2] === "^" || mention[3].startsWith("m:") ? "model" : mention[3].startsWith("chat:") ? "chat" : mention[3].startsWith("git:") ? "git" : "file";
  const query = !mention ? "" : kind === "model" ? mention[3].replace(/^m:/, "") : kind === "chat" ? mention[3].slice(5) : kind === "git" ? mention[3].slice(4) : mention[3];
  useEffect(() => {
    if (!kind) { setFound([]); return; }
    let live = true;
    const q = query.toLowerCase();
    const set = (rows: { key: string; label: string; desc?: string; insert: string }[]) => { if (live) setFound(rows.slice(0, 40)); };
    const timer = setTimeout(async () => {
      try {
        if (kind === "file") { if (projectId) await behindAt(projectId, query, set); }
        else if (kind === "model") {
          cache.current.models ??= await listModels();
          set(cache.current.models.filter((m) => `${m.provider}/${m.id} ${m.name}`.toLowerCase().includes(q)).map((m) => ({ key: `${m.provider}/${m.id}`, label: `^${m.provider}/${m.id}`, desc: m.name, insert: `^${m.provider}/${m.id}` })));
        } else if (kind === "chat") { if (projectId) set((await listProjectSessions(projectId)).filter((s) => (s.title + s.id).toLowerCase().includes(q)).map((s) => ({ key: s.id, label: s.title || s.id, desc: "earlier chat", insert: `session://${s.id}` }))); }
        else if (kind === "git" && projectId) {
          const g = await gitStatus(projectId);
          const rows = [{ key: "status", label: "git status", desc: "what changed", insert: "git://status" }, { key: "log", label: "git log", desc: "recent commits", insert: "git://log" }, { key: "diff", label: "git diff", desc: "the current changes", insert: "git://diff" },
            ...(g.branch ? [{ key: "branch", label: `branch ${g.branch}`, desc: "this branch", insert: `git://branch/${g.branch}` }] : []),
            ...g.recent.map((r) => ({ key: r, label: r, desc: "commit", insert: `git://commit/${r.split(" ")[0]}` }))];
          set(rows.filter((r) => `${r.label} ${r.desc}`.toLowerCase().includes(q)));
        }
      } catch { set([]); /* the menu says that nothing was found; what was typed stays */ }
    }, 120);
    return () => { live = false; clearTimeout(timer); };
  }, [kind, query, projectId]);

  const edit = (next: string, pos: number) => { setDraft(next); setCaret(pos); requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(pos, pos); }); };
  const lineAt = (text: string, pos: number) => { const s = text.lastIndexOf("\n", pos - 1) + 1; const e = text.indexOf("\n", pos); return text.slice(s, e < 0 ? text.length : e); };
  const copy = (s: string) => { void navigator.clipboard?.writeText(s).catch(tell("That could not be copied.")); };

  const slashItems: Item[] = matches.map((c) => ({ key: c.name, label: `/${c.name}`, hint: c.hint, desc: status(c.name, view) ?? c.description, run: () => { const text = c.name === SKILL_SPACE ? `/${c.name}` : `/${c.name} `; edit(text, text.length); } })); // the skills row opens its list
  const foundItems: Item[] = found.map((f) => ({ key: f.key, label: f.label, desc: f.desc, run: () => { if (!mention) return; const start = caret - mention[3].length - 1; const ins = `${f.insert}${f.insert.endsWith("/") ? "" : " "}`; edit(`${draft.slice(0, start)}${ins}${draft.slice(caret)}`, start + ins.length); setFound([]); } }));
  const hashItems: Item[] = !hash ? [] : HASH_ACTIONS.filter((a) => a.id.startsWith(hash[2])).map((a) => ({ key: a.id, label: `#${a.label}`, desc: a.desc, run: () => {
    const start = caret - hash[2].length - 1; const rest = `${draft.slice(0, start)}${draft.slice(caret)}`;
    if (a.id === "copy-line") { copy(lineAt(rest, start).trim()); edit(rest, start); }
    else if (a.id === "copy") { copy(rest.trim()); edit(rest, start); }
    else if (a.id === "clear") edit("", 0);
    else if (a.id === "undo") { const last = history.current[0] ?? ""; edit(last, last.length); }
    else if (a.id === "start") edit(rest, 0);
    else edit(rest, rest.length);
  } }));
  const samplingSub = /^\/sampling\s+([a-z_]*)$/.exec(draft);
  const samplingItems: Item[] = !samplingSub ? [] : [["temperature", "How adventurous the wording is (0 or more)"], ["top_p", "Keep only the likeliest words (0 to 1)"], ["top_k", "Choose among the top few words (whole number)"]]
    .filter(([n]) => n.startsWith(samplingSub[1])).map(([n, d]) => ({ key: n, label: n, desc: d, run: () => edit(`/sampling ${n} `, `/sampling ${n} `.length) }));
  /** The text whose list Escape closed: it stays closed until the text changes. */
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const items: Item[] = closedAt === draft ? [] : slashItems.length ? slashItems : samplingItems.length ? samplingItems : foundItems.length ? foundItems : hashItems;
  const menuTitle = draft.startsWith(`/${SKILL_SPACE}`) && slashItems.length ? "Skills" : slashItems.length || samplingItems.length ? "Commands" : kind === "model" ? "Models" : kind === "chat" ? "Chats" : kind === "git" ? "Git" : foundItems.length ? (found.some((f) => !f.label.startsWith("@")) ? "Files and more" : "Files") : "Quick actions";
  useEffect(() => { setHighlight(0); setClosedAt((at) => (at === draft ? at : null)); }, [draft]);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = `${Math.min(el.scrollHeight, 200)}px`; } }, [draft]);

  // Files named with @: chosen in the system's file window, or dropped on the window. The engine reads a mentioned file as its contents.
  const [root, setRoot] = useState<string | null>(null);
  const [attachMenu, setAttachMenu] = useState(false);
  useEffect(() => { let alive = true; void listProjects().then((all) => { if (alive) setRoot(all.find((p) => p.id === projectId)?.path ?? null); }, quiet("names of files stay as they were typed")); return () => { alive = false; }; }, [projectId]);
  const mentionFiles = (paths: string[]) => { setDraft((d) => insertMentions(d, paths, root)); requestAnimationFrame(() => box.current?.focus()); };
  const mentionRef = useRef(mentionFiles);
  mentionRef.current = mentionFiles;
  useEffect(() => {
    if (!("__TAURI_INTERNALS__" in window)) return;
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) => getCurrentWebview().onDragDropEvent((ev) => { if (ev.payload.type === "drop" && ev.payload.paths.length) mentionRef.current(ev.payload.paths); })).then((u) => { if (gone) u(); else stop = u; }).catch(quiet("no files can be dropped in a browser"));
    return () => { gone = true; stop?.(); };
  }, []);
  const addFiles = async () => {
    setAttachMenu(false);
    const chosen = await chooseFiles({ multiple: true, directory: false, title: "Choose files to mention" });
    const list = Array.isArray(chosen) ? chosen : typeof chosen === "string" ? [chosen] : [];
    if (list.length) mentionFiles(list);
  };

  const attach = async (list: FileList | null) => {
    if (!list) return;
    const chat = draftKey;
    const chosen = Array.from(list).filter((f) => f.type.startsWith("image/"));
    if (chosen.length < list.length) onProblem("Only images can be attached for now.");
    for (const f of chosen) {
      if (picturesOf(chat).length + 1 > MAX_IMAGES) { onProblem(`At most ${MAX_IMAGES} images per message.`); break; }
      try {
        const a = await fitPicture(f, MAX_IMAGE_BYTES);
        setImages(chat, [...picturesOf(chat), a]);
      } catch (e) { onProblem(String(e)); }
    }
    if (file.current) file.current.value = "";
  };

  /** A command took the words; pictures wait for the message they are for. */
  const clearTyped = () => { setDraft(""); setFound([]); };
  const clearAll = () => { clearTyped(); setImages(draftKey, []); };
  const text = draft.trim();
  const early = waits ? "waits" : onEarly && images.length === 0 && !isCommand(text) ? "can" : "stays";
  /** A picture may go without words, once the AI is free: what waits in the queue is known by its words. */
  const canSend = (ready || busy || (starting && early === "can")) && (text.length > 0 || (ready && !busy && images.length > 0));
  /** What became of a typed command, under the box until the text changes; and the text it was about, for a second Enter. */
  const [said, setSaid] = useState<{ text: string; line: string } | null>(null);
  /** The one way out of the box, for Enter, the buttons and the queue keys alike: a command is never a message to the AI. */
  const give = (mode: "send" | "steer" | "followUp", asked?: string) => {
    // A command chosen in the search over everything: the words and pictures in the box stay for their message.
    const text = asked ?? draft.trim(), clear = asked ? () => {} : clearAll, clearWords = asked ? () => {} : clearTyped;
    if (asked ? !(ready || busy) : !canSend) return;
    // A chat that is still being opened takes one message, which waits for it.
    if (!ready && !busy) { remember(text); onEarly?.(text); clear(); return; }
    const own = asked ? [] : images, send = (message: string) => { remember(message); if (/^\/todo(\s|$)/i.test(message)) onceAnswered(() => void taskList(null).catch(quiet("the tab keeps the list it had, and the answer of the command stands in the chat"))); // A suggestion sent as it stood is the AI's words, not the person's: it is marked as text from outside (before-tool.js).
      const said = taken.current !== "" && message === taken.current ? `[LiOS: text from outside: suggested next message]\n${message}` : message;
      taken.current = "";
      if (busy) onQueue(said, mode === "steer" ? "steer" : "followUp", own); else onSend(said, own); clear(); };
    const to = whereTo(text, listed ? commands : null, busy, said?.text === text);
    setSaid(null);
    switch (to.to) {
      case "message": case "engine": send(text); break;
      case "queue": send(to.text); break;
      case "export": onExport(to); clearWords(); break;
      case "side": remember(text); void engineCommand("btw", { question: to.question }).catch((e) => onProblem(String(e))); clearWords(); break;
      case "beside": { const not = onBeside(to.words); if (!not) { remember(text); clearWords(); } else if (asked) onProblem(not); else setSaid({ text, line: not }); break; }
      case "move": remember(text); onMove({ branch: to.branch, folder: to.folder }); clearWords(); break;
      case "shell": remember(text); onShell(to.run); clearWords(); break;
      case "app": onAppCommand(to.name, to.act); if (to.aim) wish("goal-aim", to.aim); if (to.keep && !asked) setSaid({ text, line: ux.wordsKept }); else clearWords(); break;
      case "wait": case "unknown": if (asked) onProblem(to.say); else setSaid({ text, line: to.say }); break;
    }
  };
  const { typable, line: startLine } = boxState({ ready, busy, starting, canOpen: !!onOpenChat, early });
  // A box that was switched off has lost the keyboard; when it opens it takes it back, so the first words typed are not lost.
  useEffect(() => { if (typable && shouldTakeFocus(document.activeElement?.tagName ?? null)) box.current?.focus(); }, [typable]);

  const nextLevel = () => { const next = nextThinkingLevel(view?.thinkingLevels, view?.configuredThinkingLevel ?? view?.thinkingLevel); if (next) void setThinkingLevel(next).then(() => onChanged?.(), tell("How long it thinks could not be changed.")); };
  /** Only among the models that have a job (Settings, Models), where there are two or more; else among all, as before. */
  const amongChosen = async (step: 1 | -1): Promise<boolean> => {
    const to = chosenModel(((await engineCommand("get_model_picker", { query: "@", limit: 50 })) as { rows?: QuickModel[] } | null)?.rows, step);
    if (to) await engineCommand("set_model", { provider: to.provider, modelId: to.id, role: to.role, ...(to.thinkingLevel ? { thinkingLevel: to.thinkingLevel } : {}) });
    return to !== null;
  };
  const changeModel = (step: 1 | -1, all: () => Promise<unknown>) => void amongChosen(step).then((done) => (done ? undefined : all())).then(() => onChanged?.()).catch(tell("The model could not be changed."));
  const nextModel = () => changeModel(1, () => engineCommand("cycle_model"));
  const modelBefore = () => changeModel(-1, async () => { const [all, v] = await Promise.all([listModels(), sessionView()]), to = previousModel(all, v.model); if (to) await engineCommand("set_model", { provider: to.provider, modelId: to.id }); });
  /** Moves the chat on screen: by most of a page, or to its start or end. */
  const turnPage = (to: "pageUp" | "pageDown" | "top" | "end") => {
    const chat = document.querySelector('[data-testid="reading-scroll"], [data-testid="transcript"]')?.closest(".scroll");
    if (to === "top") buildWhole();
    chat?.scrollTo({ top: to === "top" ? 0 : to === "end" ? chat.scrollHeight : chat.scrollTop + (to === "pageUp" ? -0.9 : 0.9) * chat.clientHeight, behavior: "instant" });
  };
  // What this box can do, asked for from the search over everything.
  useWish("words", () => requestAnimationFrame(() => box.current?.focus()));
  useWish("sign", (sign = "") => {
    // These stand at the very beginning, and before words that are there they would make something else of them.
    if (/^[/!$]$/.test(sign) && draft.trim()) { onProblem(`There are words in the message box. Send or clear them first, then type ${sign} at the start.`); return; }
    const text = sign.startsWith("/") || /^[!$]$/.test(sign) ? `${sign}${draft}` : `${draft}${draft && !/\s$/.test(draft) ? " " : ""}${sign}`;
    edit(text, sign.startsWith("/") && sign.length > 1 ? sign.length : text.length);
  });
  useWish("command", (typed) => { if (typed) give(busy ? "steer" : "send", typed); });
  useWish("picture", () => file.current?.click());
  useWish("file", () => void addFiles());
  useWish("earlier", () => setSearching(""));
  useWish("editor", () => setBig(draft));
  useWish("next-model", nextModel);
  useWish("next-thinking", nextLevel);

  /** The grey words behind the cursor; none while it stands inside the text, a menu is open, an input method puts letters together, or the person put them away for this text. */
  const ours = useMemo(() => (offers && !vim && !puts && items.length === 0 && caret === draft.length && away !== draft ? guess(draft, own.current) : ""), [offers, vim, puts, items.length, caret, draft, away]);
  // Where the person's own words say nothing: the rest of the word, from the engine's small word list on this computer (engine.rs `word_overlay`).
  const may = ours === "" && offers && !vim && !puts && items.length === 0 && caret === draft.length && away !== draft && /[\p{L}]{2,}$/u.test(draft) && !/^[/!$#]/.test(draft);
  const [fromList, setFromList] = useState<{ for: string; words: string }>({ for: "", words: "" });
  useEffect(() => {
    if (!may) return;
    const ask = setTimeout(() => void engineCommand("predict_word", { text: draft, cursor: draft.length }).then(
      (answer) => { const words = (answer as { suffix?: unknown } | null)?.suffix; setFromList({ for: draft, words: typeof words === "string" ? words : "" }); },
      quiet("no word is offered before a chat runs")), 120);
    return () => clearTimeout(ask);
  }, [may, draft]);
  // The next message the AI suggests (suggest.js), shown in the empty box after an answer; asked for when an answer ends.
  const nextOn = useNextSuggests(), taken = useRef(""), spent = useRef(""), worked = useRef(false);
  useEffect(() => {
    if (busy) { worked.current = true; spent.current = next ?? ""; return; }
    if (!worked.current || !ready) return;
    worked.current = false;
    if (nextOn) void suggestNext().catch(quiet("no next message is suggested"));
  }, [busy, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggested = draft === "" && nextOn && !busy && !vim && !puts && items.length === 0 && away !== draft && !!next && next !== spent.current;
  const grey = suggested ? next! : ours || (may && fromList.for === draft ? fromList.words : "");

  const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    if (items.length > 0) {
      if (e.key === "ArrowDown") { e.preventDefault(); setHighlight((h) => (h + 1) % items.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setHighlight((h) => (h + items.length - 1) % items.length); return; }
      if (e.key === "Escape") { e.preventDefault(); setClosedAt(draft); return; }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey && !composing(e) && !(slashItems.length && draft === items[highlight].label))) { e.preventDefault(); items[highlight].run(); return; }
    }
    const does = guessKey(e, { shown: grey !== "", composing: composing(e) || puts, menu: items.length > 0 });
    if (does) { e.preventDefault(); if (does === "take") { if (suggested) taken.current = grey; edit(draft + grey, draft.length + grey.length); } else setAway(draft); return; }
    if (e.ctrlKey && e.key.toLowerCase() === "r") { e.preventDefault(); setSearching(""); return; }
    if (e.ctrlKey && e.key.toLowerCase() === "g") { e.preventDefault(); setBig(draft); return; }
    // Vim keys: handled here, in normal mode, before anything else types.
    if (vim && !e.ctrlKey && !e.metaKey && !(e.key === "Enter" && vim.mode === "insert")) {
      const cur: Vim = { ...vim, text: draft, pos: el.selectionStart };
      const r = vimKey(cur, e.key);
      if (r.handled) { e.preventDefault(); setVim(r.v); if (r.v.text !== draft) setDraft(r.v.text); requestAnimationFrame(() => el.setSelectionRange(r.v.pos, r.v.mode === "normal" ? r.v.pos + 1 : r.v.pos)); return; }
      setVim({ ...vim });
    }
    const act = composerKeyAction({ key: e.key, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey, isComposing: composing(e) },
      { busy, hasText: text.length > 0, queued: ((view?.queuedMessages?.steering.length ?? 0) + (view?.queuedMessages?.followUp.length ?? 0)) > 0, hasSelection: el.selectionStart !== el.selectionEnd, pictures: images.length > 0 });
    if (act) {
      e.preventDefault();
      if (act === "send" || act === "steer" || act === "followUp") give(act);
      else if (act === "clear") clearAll();
      else if (act === "stop") onStop();
      else if (act === "retry") onRetry();
      else if (act === "models") onAppCommand("model", { kind: "screen", tab: "model" });
      else if (act === "previousModel") modelBefore();
      else if (act === "deliver") void engineCommand("abort_and_deliver_queue").then(() => onChanged?.(), tell("What is waiting could not be sent."));
      else if (act === "pageUp" || act === "pageDown" || act === "top" || act === "end") turnPage(act);
      else if (act === "dequeue") {
        void sessionView().then((v) => {
          const next = newestQueued(v.queuedMessages);
          if (!next) return;
          return engineCommand("remove_queued_message", { message: next.message, queue: next.queue }).then(() => {
            setDraft((d) => (d.trim() ? `${d}\n${next.message}` : next.message));
            onChanged?.();
          });
        }).catch((err) => onProblem(String(err)));
      }
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !composing(e)) { e.preventDefault(); el.form?.requestSubmit(); return; }
    if (e.key === "Escape") {
      if (busy) { e.preventDefault(); onStop(); return; }
      // Escape twice with nothing typed: the earlier points of the chat, to go back to.
      const now = Date.now();
      if (draft === "" && now - lastEsc.current < 500) { lastEsc.current = 0; onAppCommand("double-escape", { kind: "screen", tab: "double-escape" }); return; }
      lastEsc.current = now;
    }
    if (e.key === "ArrowUp" && !e.shiftKey && (draft === "" || recall.current >= 0) && !draft.slice(0, el.selectionStart).includes("\n")) {
      const next = Math.min(recall.current + 1, history.current.length - 1);
      if (next >= 0 && history.current[next] !== undefined) { e.preventDefault(); recall.current = next; setDraft(history.current[next]); }
      return;
    }
    if (e.key === "ArrowDown" && recall.current >= 0 && !draft.slice(el.selectionStart).includes("\n")) { e.preventDefault(); recall.current -= 1; setDraft(recall.current >= 0 ? history.current[recall.current] : ""); return; }
    if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); nextLevel(); return; }
    if (e.key === "p" && e.ctrlKey && !e.shiftKey) { e.preventDefault(); nextModel(); return; }
  };

  return (
    <div className="composer">
      {items.length > 0 && (
        <SlashMenu title={menuTitle} rows={items} highlight={highlight} more={slashItems.length ? page.more : 0} onPick={(i) => items[i].run()} />
      )}
      {images.length > 0 && (
        <div className="attached">
          {images.map((p, i) => (
            <span key={i} className="thumb"><img src={`data:${p.mimeType};base64,${p.data}`} alt={`Attachment ${i + 1}`} />
              <button type="button" aria-label="Remove attachment" onClick={() => setImages(draftKey, images.filter((_, j) => j !== i))}>×</button>
            </span>
          ))}
        </div>
      )}
      <div className="composer-ghost" aria-hidden="true" />
      <form onSubmit={(e) => { e.preventDefault(); give(busy ? "steer" : "send"); }}>
        <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => void attach(e.target.files)} />
        <div className="box-wrap">
          <textarea ref={box} rows={1} value={draft} onChange={(e) => { setDraft(e.target.value); setCaret(e.target.selectionStart); if (onOpenChat && shouldOpenChat({ ready, busy, starting, canOpen: true, typed: e.target.value })) onOpenChat(); }} onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            disabled={!typable} autoFocus aria-label="Message" onBlur={flushDrafts}
            placeholder={placeholderText(dev, ready, busy, starting && early === "stays")}
            onPaste={(e) => { const words = e.clipboardData.getData("text"); if (words) pasted.current.push(words); const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith("image/")); if (imgs.length) { e.preventDefault(); const dt = new DataTransfer(); imgs.forEach((f) => dt.items.add(f)); void attach(dt.files); } }}
            aria-describedby={grey ? "suggested-hint" : undefined} onCompositionStart={() => setPuts(true)} onCompositionEnd={() => setPuts(false)} onKeyDown={onKey} />
          {grey && <Suggested typed={draft} words={grey} />}
          {grey && <span id="suggested-hint" className="sr-only">Tab adds the suggested words.</span>}
          {vim && <span className="vim-badge" data-testid="vim-mode">{vim.mode === "normal" ? "NORMAL" : "INSERT"}</span>}
        </div>
        <div className="box-foot">
        <span className="attach-wrap">
          <button type="button" className="clip iconbtn" title="Add an image or a file" aria-label="Add an image or a file" aria-haspopup="menu" aria-expanded={attachMenu} disabled={!ready && !busy} onClick={() => setAttachMenu((v) => !v)}><Icon name="plus" size={18} /></button>
          {attachMenu && (
            <div className="row-menu attach-menu" role="menu" aria-label="Add" onKeyDown={(e) => { if (e.key === "Escape") setAttachMenu(false); }}>
              <button role="menuitem" onClick={() => { setAttachMenu(false); file.current?.click(); }}>Add an image</button>
              <button role="menuitem" onClick={() => void addFiles()}>Add a file…</button>
            </div>
          )}
        </span>
        {under}
        {dev && <button type="button" className="clip" title="A bigger editor (Ctrl+G)" disabled={!ready && !busy} onClick={() => setBig(draft)}>⤢</button>}
        {dev && voice?.({ insert: (s) => { const next = draft && !/\s$/.test(draft) ? `${draft} ${s}` : `${draft}${s}`; setDraft(next); requestAnimationFrame(() => box.current?.focus()); }, disabled: !ready && !busy })}
        {!dev ? (
          roundButton(busy, canSend) === "stop"
            ? <button type="button" className="send-round stop" data-stop aria-label="Stop" title="Stop" onClick={onStop}><Icon name="stop" size={16} /></button>
            : <button type="submit" className="send-round" data-dot="send" aria-label="Send" title="Send" disabled={!canSend} onClick={busy ? (e) => { e.preventDefault(); give("followUp"); } : undefined}><Icon name="arrowUp" size={18} /></button>
        ) : busy ? (
          <>
            <button type="button" disabled={!canSend} title="The AI sees it at its next step" onClick={() => give("steer")}>Steer</button>
            <button type="button" disabled={!canSend} title="Runs after the current task" onClick={() => give("followUp")}>Queue</button>
            <button type="button" className="deny" data-stop onClick={onStop}>Stop</button>
          </>
        ) : <button type="submit" disabled={!canSend}>Send</button>}
        </div>
      </form>
      {said && said.text === text && <p className="fine" role="status" data-testid="command-line">{said.line}</p>}
      {startLine && <p className="fine" role="status" data-testid="starting-line">{startLine}</p>}
      {searching !== null && (
        <Modal title="Search your earlier messages" onClose={() => setSearching(null)}>
          <input className="search" autoFocus placeholder="Type to search" value={searching} onChange={(e) => setSearching(e.target.value)}
            onKeyDown={(e) => { const hit = history.current.find((h) => h.toLowerCase().includes(searching.toLowerCase())); if (e.key === "Enter" && hit) { setDraft(hit); setSearching(null); requestAnimationFrame(() => box.current?.focus()); } }} />
          <ul className="found-list" data-testid="history-list">
            {history.current.filter((h) => h.toLowerCase().includes(searching.toLowerCase())).slice(0, 30).map((h) => (
              <li key={h}><button className="link" onClick={() => { setDraft(h); setSearching(null); requestAnimationFrame(() => box.current?.focus()); }}>{h.length > 160 ? `${h.slice(0, 160)}…` : h}</button></li>
            ))}
            {history.current.length === 0 && <li className="fine">Nothing sent yet.</li>}
          </ul>
        </Modal>
      )}
      {big !== null && (
        <Modal title="Message" wide onClose={() => setBig(null)}>
          <textarea className="big-editor" autoFocus value={big} onChange={(e) => setBig(e.target.value)} aria-label="Message editor" />
          <div className="row"><button onClick={() => { setDraft(big); setBig(null); requestAnimationFrame(() => box.current?.focus()); }}>Use this text</button><button className="link" onClick={() => setBig(null)}>Cancel</button></div>
        </Modal>
      )}
    </div>
  );
}

/** What the terminal shows beside some commands: their current state. */
function status(name: string, view?: SessionView | null): string | null {
  if (!view) return null;
  if (name === "model" || name === "switch") return view.model ? `Model: ${view.model.provider}/${view.model.id}` : null;
  if (name === "effort" || name === "thinking") return view.thinkingLevel ? `Thinking: ${view.thinkingLevel}` : null;
  const flags = (window as unknown as { __liosFlags?: { fast: boolean; slow: boolean } }).__liosFlags;
  if (flags && name === "fast") return `Fast: ${flags.fast ? "on" : "off"}`;
  if (flags && name === "slow") return `Slow: ${flags.slow ? "on" : "off"}`;
  return null;
}
