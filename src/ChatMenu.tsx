import { newLook } from "./newlook/look";
import { useEffect, useRef, useState } from "react";
import { useNamesHidden } from "./accountNames";
import { orElse, quiet } from "./failed";
import { Icon } from "./icons";
import { accountCards, chooseModel, clearContext, listModels, sessionView } from "./ipc";
import { type MenuItem, MenuList } from "./kit/Menu";
import type { Choice } from "./kit/Select";
import { modelChoices, modelKey, modelOfKey } from "./modelChoices";
import { copyLastReply } from "./shell/ChatTools";
import type { PageId } from "./shell/stageNav";
import { useUsed } from "./used";
import { ux } from "./uxText";

/** So many models are offered at once; all of them, with a search, are one press further. */
const FEW = 9;

/** ••• under the message box: everything about this chat that is not its words. The model stands first and opens its own short list in the same place. */
export function ChatMenu({ ready, model, team, waiting, openPage, onFork, onPrint, onHistory, onChanged, onProblem }: {
  /** The chat is at rest. While the AI works the menu opens all the same; only what would take the chat away from under it waits. */ ready: boolean; model: string; team?: { on: boolean; disabled: boolean; onChange: (on: boolean) => void }; /** Messages that wait. */ waiting: number;
  openPage: (page: PageId, part?: string) => void; onFork: () => void; /** Left out while there is nothing to print. */ onPrint?: () => void; onHistory: (kind: "tree" | "rewind") => void; onChanged: () => void; onProblem: (m: string) => void;
}) {
  const [open, setOpen] = useState<"all" | "models" | "clear" | null>(null), button = useRef<HTMLButtonElement>(null), next = useRef<"models" | "clear" | null>(null), hidden = useNamesHidden();
  const used = useUsed(hidden, open === "all"), [models, setModels] = useState<{ all: Choice[]; now: string | null } | null>(null);
  useEffect(() => {
    if (open !== "all") return;
    void Promise.all([listModels(), accountCards().catch(orElse([], "the models then stand without their provider's title")), sessionView().catch(orElse(null, "without a chat none is chosen yet"))])
      .then(([list, cards, view]) => setModels({ all: modelChoices(list, cards), now: view?.model?.provider ? modelKey(view.model as { provider: string; id: string }) : null }), quiet("the page of the models says what went wrong"));
  }, [open]);
  // The list that follows opens when the one before it is gone: both stand at the same button.
  const close = (back?: boolean) => { const to = next.current; next.current = null; setOpen(to); if (!to && back !== false) button.current?.focus(); };
  const then = (what: "models" | "clear") => () => { next.current = what; close(); };
  const pick = (key: string) => void chooseModel(...modelOfKey(key)).then(onChanged, (e) => onProblem(String(e)));
  const few = models ? [...models.all.filter((m) => m.id === models.now), ...models.all.filter((m) => m.id !== models.now)].slice(0, FEW) : [];
  // The new look says why once for each greyed row, as its description; written beside four names it broke them.
  const waits = ready ? {} : { disabled: true, ...(newLook() ? { says: "After this answer" } : { value: "After this answer" }) };
  // Which of two it is stands at the right end in the new look, under the name in the old one.
  const second = (text: string | undefined) => (newLook() ? { value: text } : { says: text });
  const items: (MenuItem | "line")[] = open === "models" ? [
    ...few.map((m): MenuItem => ({ id: m.id, label: m.label, disabled: m.disabled, ...(m.disabled ? { says: m.detail } : {}), ...second(m.disabled ? undefined : m.detail ?? (new Set(few.map((f) => f.group)).size > 1 ? m.group : undefined)), on: m.id === models!.now, onPick: () => pick(m.id) })), ...(few.length ? ["line" as const] : []),
    { id: "more", label: models && models.all.length > few.length ? `All ${models.all.length} models…` : "Accounts and models…", onPick: () => openPage("account", "Models") },
  ] : open === "clear" ? [
    // The keyboard stands on the first row: Enter twice must not clear anything.
    { id: "no", label: "No, keep it", onPick: () => {} },
    { id: "yes", label: "Yes, clear it", says: "The AI forgets this chat so far. Your words stay here to read.", danger: true, onPick: () => void clearContext().then(() => { onChanged(); onProblem("The AI starts fresh from here. It no longer knows what stands above."); }, (e) => onProblem(String(e))) },
  ] : [
    { id: "model", label: "Model", value: model, more: true, onPick: then("models") },
    ...(team ? [{ id: "helpers", label: ux.teamName, ...(team.disabled && newLook() ? { says: "After this answer" } : {}), value: team.disabled && !newLook() ? `${team.on ? "On" : "Off"}, after this answer` : team.on ? "On" : "Off", disabled: team.disabled, onPick: () => team.onChange(!team.on) }] : []), "line",
    { id: "goal", label: "Set a goal…", onPick: () => openPage("tools", "Goal") }, { id: "side", label: "Ask on the side…", onPick: () => openPage("tools", "Side question") },
    ...(waiting ? [{ id: "queue", label: "Waiting messages", value: String(waiting), onPick: () => openPage("tools", "Queue") }] : []), "line",
    { id: "copy", label: "Copy the last answer", onPick: () => copyLastReply(onProblem) }, ...(onPrint ? [{ id: "print", label: "Print or save as PDF…", ...waits, onPick: onPrint }] : []), { id: "fork", label: "Go on in a copy", ...waits, onPick: onFork }, { id: "rewind", label: "Go back to an earlier point…", ...waits, onPick: () => onHistory("rewind") }, { id: "tree", label: "All branches of this chat…", ...waits, onPick: () => onHistory("tree") }, "line",
    { id: "usage", label: "Used in this chat", value: used, onPick: () => openPage("usage") }, { id: "tools", label: "More for this chat…", onPick: () => openPage("tools", "Session") },
    { id: "clear", label: "Clear this chat…", danger: true, ...waits, onPick: then("clear") }, "line",
    { id: "settings", label: "Settings…", keys: "mod+,", onPick: () => openPage("settings") },
  ];
  return <>
    <button ref={button} type="button" className="line-button dots" aria-label="More" aria-haspopup="menu" aria-expanded={open !== null} title="Model, helpers and everything else of this chat" onClick={() => setOpen(open ? null : "all")} data-testid="more-button"><Icon name="more" size={14} /></button>
    {open && button.current && <MenuList key={open} label={open === "models" ? "Models" : open === "clear" ? "Clear this chat?" : "This chat"} under={button.current} onClose={close} items={items} />}
  </>;
}
