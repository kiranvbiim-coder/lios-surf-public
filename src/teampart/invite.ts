import { invoke } from "../host";

/** An invitation pressed as a link, until the join screen has taken it into its box. */
let waiting: string | null = null;
const drawn = new Set<() => void>();
const set = (to: string | null) => { waiting = to; for (const draw of [...drawn]) draw(); };
export const subscribeInvite = (draw: () => void) => { drawn.add(draw); return () => { drawn.delete(draw); }; };
export const waitingInvite = () => waiting;
export const inviteTaken = () => set(null);

/** Asks the host for a link, now and whenever one comes. `came` runs for each. */
export async function hearInvites(came: () => void): Promise<() => void> {
  const take = async () => { const link = await invoke<string | null>("take_invite_link"); if (link) { set(link); came(); } };
  const { listen } = await import("@tauri-apps/api/event");
  const stop = await listen("invite-link", () => void take());
  await take();
  return stop;
}
