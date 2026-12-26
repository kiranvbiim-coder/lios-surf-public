// Handing the team over (CONTRACT 5.5, 8.): what the next owner sends to the present one. No secret, but nobody may put in his own: it is signed by the next owner's computer.
import { b64d, b64e } from "../codec.ts";
import { deviceIsHere } from "../core/evaluate.ts";
import { acceptRecovery, nextSigned, recoveryAccepted, signNext, type Identity, type NextBody } from "../core/records.ts";
import type { Computer } from "../core/computer.ts";

const HEAD = "lios-next1.";
export function nextMessage(c: Computer, next: Identity): string {
  const { now, state } = c.set.now, person = now.deviceOwner.get(c.me)!, b: NextBody = { team: c.set.team, person, device: c.me, sign_pub: next.sign.pub, box_pub: next.box.pub, accept: acceptRecovery(c.set.team, person, next) };
  return `${now.people.get(person)?.name ?? "Somebody"} is ready to become the owner of "${state.name}" in LiOS.\nIn LiOS: People, their name, "Hand the team over", and paste this whole message.\n\n${HEAD}${b64e(new TextEncoder().encode(JSON.stringify({ ...b, sig: signNext(b, c.author.me.sign) })))}`;
}
/** Refuses in words. `person`: who was chosen on the screen. */
export function readNext(c: Computer, person: string, text: string): { sign_pub: string; box_pub: string; accept: string } {
  const e = c.set.now, name = e.now.people.get(person)?.name ?? "this person", all = text.replace(/\s+/g, ""), at = all.indexOf(HEAD); let b: (NextBody & { sig: string }) | null = null;
  try { b = at < 0 ? null : JSON.parse(new TextDecoder().decode(b64d(/^[A-Za-z0-9_-]*/.exec(all.slice(at + HEAD.length))![0]))) as NextBody & { sig: string }; } catch { /* below */ }
  if (!b || ![b.team, b.person, b.device, b.sign_pub, b.box_pub, b.accept, b.sig].every((x) => typeof x === "string")) throw new Error(`This is not the whole message from ${name}.`);
  if (b.team !== c.set.team) throw new Error("This message is for another team."); if (b.person !== person) throw new Error(`This message is not from ${name}.`);
  const pub = e.now.people.get(person)?.devices.get(b.device)?.sign_pub;
  if (!pub || !deviceIsHere(e, b.device) || e.now.unconfirmed.has(b.device) || !nextSigned(b, b.sig, pub) || !recoveryAccepted({ team: b.team, person, sign_pub: b.sign_pub, box_pub: b.box_pub }, b.accept)) throw new Error(`This message does not come from ${name}'s computer. Ask ${name} for it again, by phone or face to face.`);
  return { sign_pub: b.sign_pub, box_pub: b.box_pub, accept: b.accept };
}
