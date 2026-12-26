// The team's screens on real data, from the program of this computer.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Documents } from "../documents.tsx";
import { Messages } from "../messages.tsx";
import { asking, Frame, mayInvite } from "../frame.tsx";
import { People } from "../people.tsx";
import { Button, Team, useTeam } from "../parts.tsx";
import { State } from "../kit/parts.tsx";
import { remote } from "../remote.ts";
import type { PeopleSource, StartSource } from "../source.ts";
import { Start } from "../start.tsx";
import { Tasks } from "../tasks.tsx";

document.documentElement.dataset.theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
function Page({ source }: { source: PeopleSource & StartSource }) {
  useTeam(source); const start = source.start(), [tab, setTab] = useState<"messages" | "documents" | "tasks" | "people">("messages"), [room, setRoom] = useState<string | undefined>(), [doc, setDoc] = useState<string | undefined>(), [inviting, setInviting] = useState(false);
  const button = (t: typeof tab, name: string) => <Button type="button" main={tab === t} quiet={tab !== t} aria-current={tab === t ? "page" : undefined} onClick={() => { setInviting(false); setTab(t); }}>{name}</Button>;
  if (start) return <Start source={source} view={start} />;
  document.title = `LiOS, ${source.me().name}`; const n = asking(source).length;
  return <div className="shell"><nav className="pagetop" aria-label="LiOS">{button("messages", "Messages")}{source.docs && button("documents", "Documents")}{button("tasks", "Tasks")}{button("people", n ? `People (${n} waiting)` : "People")}<span className="who mut">{source.me().name}'s computer</span></nav>
    <main><Frame source={source} onPeople={tab === "people" ? undefined : () => setTab("people")}>{tab === "messages" ? <Messages source={source} room={room} onRoom={setRoom} onInvite={mayInvite(source) ? () => { setInviting(true); setTab("people"); } : undefined} /> : tab === "documents" && source.docs ? <Documents source={source} docs={source.docs} at={doc} onOpen={setDoc} /> : tab === "tasks" ? <Tasks source={source} /> : <People source={source} inviting={inviting} onRoom={(id) => { setRoom(id); setTab("messages"); }} />}</Frame></main></div>;
}
const code = location.hash.slice(1); if (code) history.replaceState(null, "", location.pathname); // it leaves the address and the history at once
let key = code || sessionStorage.getItem("lios") || "";
const root = createRoot(document.getElementById("root")!);
const source = await remote(`ws://${location.host}/live`, { get: () => key, set: (s) => { key = s; sessionStorage.setItem("lios", s); } }, (why) => root.render(<Team><div className="startpage"><div className="middle">{why === "deleted" ? <State kind="empty" title="This team is no longer on this computer" says="Its words and its keys are deleted here. You can close this window." /> : <State kind="error" title="This window can't be used any more" says="Your words are saved. Open LiOS again from its own button." />}</div></div></Team>));
root.render(<Team><Page source={source} /></Team>);
