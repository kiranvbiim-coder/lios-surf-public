import { useEffect, useState } from "react";
import { quiet, tell } from "./failed";
import { onQuitAsked, quitNot, quitNow } from "./ipc";
import { Button } from "./kit/parts";
import { Sheet } from "./kit/Sheet";

/** Closing the window lets the AI work on; only Quit ends it. While a chat is at work Quit says so and asks once. Closed in any way it means: not now. */
export function QuitAsk() {
  const [chats, setChats] = useState<number | null>(null), [job, setJob] = useState<string | null>(null);
  useEffect(() => {
    let end: (() => void) | undefined, gone = false;
    void onQuitAsked((n, due) => { setJob(due); setChats(n); }).then((stop) => { if (gone) stop(); else end = stop; }, quiet("a second Quit ends the app without this question"));
    return () => { gone = true; end?.(); };
  }, []);
  if (chats === null) return null;
  const not = () => { setChats(null); void quitNot().catch(quiet("the question is closed all the same")); };
  if (chats === 0) return <Sheet title={`${job ?? "A saved job has a time"}. Quit anyway?`} size="small" onClose={not} data-testid="quit-ask"
    foot={<><Button danger onClick={() => { setChats(null); void quitNow().catch(tell("LiOS-Surf could not be ended.")); }}>Quit</Button><Button ink autoFocus onClick={not}>Stay</Button></>}>
    <p>It runs only while LiOS is open. If you only close the window, LiOS stays in the menu bar and runs it.</p>
  </Sheet>;
  return <Sheet title={chats === 1 ? "The AI is still working" : `The AI is still working in ${chats} chats`} size="small" onClose={not} data-testid="quit-ask"
    foot={<><Button danger onClick={() => { setChats(null); void quitNow().catch(tell("LiOS-Surf could not be ended.")); }}>Stop it and quit</Button><Button ink autoFocus onClick={not}>Let it finish</Button></>}>
    <p>If you quit now it stops where it is. If you only close the window, it works on.</p>
  </Sheet>;
}
