import { useState } from "react";
import { createRoot } from "react-dom/client";
import { Messages } from "../messages.tsx";
import { Team } from "../parts.tsx";
import { Tasks } from "../tasks.tsx";
import { Frame } from "../frame.tsx";
import { People } from "../people.tsx";
import { Start } from "../start.tsx";
import { demoDoor, demoStart, type DoorScene, type STEPS } from "./door.ts";
import { demo, type Scene } from "./source.ts";

const q = new URLSearchParams(location.search), source = demo((q.get("screen") === "start" || q.get("screen") === "people" ? "normal" : q.get("scene") ?? "normal") as Scene);
document.documentElement.dataset.theme = q.get("theme") ?? "light";
Object.assign(window, { demo: source });
const door = demoDoor((q.get("screen") === "people" ? q.get("scene") ?? "normal" : "normal") as DoorScene, (q.get("claim") ?? undefined) as "stop" | "see" | undefined);
Object.assign(window, { door });
function Demo() {
  const [room, setRoom] = useState<string | undefined>(q.get("room") ?? undefined);
  const screen = q.get("screen");
  if (screen === "people") return <People source={door} onRoom={(id) => { location.hash = id; }} />;
  if (screen === "start") return <Start {...demoStart((q.get("scene") ?? "choose") as (typeof STEPS)[number])} />;
  return screen === "tasks" ? <Tasks source={source} /> : <Messages source={source} room={room} onRoom={setRoom} onInvite={q.get("scene") === "empty" ? () => {} : undefined} />;
}
createRoot(document.getElementById("root")!).render(<Team>{q.has("claim") || q.has("frame") ? <Frame source={door} onPeople={q.get("screen") === "people" ? undefined : () => {}}><Demo /></Frame> : <Demo />}</Team>);
