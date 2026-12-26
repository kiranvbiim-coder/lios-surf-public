import { type ReactNode, useEffect, useState } from "react";
import { useNamesHidden } from "./accountNames";
import { useAskAgain } from "./askAgain";
import { orElse, quiet } from "./failed";
import { Icon } from "./icons";
import { accountCards, accountList } from "./ipc";
import { KEYED } from "./settings/webLogic";
import { useSignIn } from "./signin";

type Who = { name: string; at: string };
/** The account that answers: the first one signed in, a key of a search service is none. Its words come from the provider's own list; a key has none.
 *  `null`: nobody is signed in. `undefined`: not known, since only a running engine can say it; it is asked again when there is one. */
function useWho(): Who | null | undefined {
  const [who, setWho] = useState<Who | null>(), { phase } = useSignIn(), again = useAskAgain();
  useEffect(() => {
    let on = true;
    if (phase === "waiting") return;
    void accountCards().then(async (cards) => {
      const card = cards.find((c) => c.connected && !KEYED.includes(c.id));
      if (!card) { if (on) setWho(null); return; }
      const at = card.title.replace(/^Sign in with /, "").replace(/ API key$/, ""), all = await accountList(card.id).catch(orElse([], "the profile then bears the name of the service")), one = all.find((a) => a.active) ?? all[0];
      if (on) setWho({ name: one?.key ? at : one?.label || at, at });
    }).catch(quiet("the profile then says nothing of an account, and asks again when a chat has its engine"));
    return () => { on = false; };
  }, [phase, again]);
  return who;
}

/** Its sign: the first letter, or the figure of a person while nobody is signed in or names are hidden. */
const Sign = ({ letter }: { letter: string | null }) => <span className="profile-sign" aria-hidden="true">{letter ?? <Icon name="user" size={14} />}</span>;

/** Who you are, for the two places that say it. */
export const profileWords = (who: Who | null | undefined, hidden: boolean): Who => ({ name: who && !hidden ? who.name : "Your profile", at: who ? who.at : who === null ? "Not signed in" : "Settings" });
export function useProfile(): Who & { sign: ReactNode } {
  const who = useWho(), hidden = useNamesHidden();
  return { ...profileWords(who, hidden), sign: <Sign letter={who && !hidden ? who.name.charAt(0).toUpperCase() : null} /> };
}

/** At the foot of the chats, as in the apps people know. A press opens you and all your settings in the panel beside the chat, where the files are too; a second one closes it. */
export function ProfileButton({ open, onOpen }: { open: boolean; onOpen: () => void }) {
  const { name, at, sign } = useProfile();
  return <div className="side-foot"><button type="button" className="profile" aria-expanded={open} aria-label={`${name} ${at}: Profile and settings`} data-testid="profile" onClick={onOpen}>
    {sign}<span className="profile-name"><span className="ellipsis">{name}</span><small className="ellipsis">{at}</small></span><Icon name="chevronRight" size={12} /></button></div>;
}
