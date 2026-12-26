// Made from host/pipe.json by tools/pipe-lines.ts. Not to be changed by hand.
import type { PackedKeys } from "./keys.ts";

export type ToHelper =
  /** The first line, once. find_address: the LiOS address server may be asked; left out: yes. machine: the hardware number of this computer, which tells a copied one from the first; never sent on, only a salted hash is kept. link_sum, worker_sum: the SHA-256 (hex) of lios-link and worker.js. Nothing else is ever started in their place (src/link/proven.ts); a LiOS-Surf that was packed always sends them, left out: development */ | { t: "start"; id: number; version: number; folder: string; keys: Record<string, PackedKeys>; find_address?: boolean; machine?: string; link_sum?: string; worker_sum?: string }
  | { t: "settings"; id?: number; find_address: boolean }
  | { t: "create"; id?: number; company: string; name: string }
  /** The owner's rescue key, while it waits in the Keychain beside the other keys: asked after create and at each start. Answered with { key }, null when nothing waits. Only for the page that shows it: never in a log */ | { t: "rescue"; id: number; team: string }
  /** Its person has kept it elsewhere. Answered when the Keychain holds the keys without it; an error means that it still waits */ | { t: "rescueDone"; id: number; team: string }
  /** This person is to become the owner. Answered with { text } for the present owner: no secret */ | { t: "nextOwner"; id: number; team: string }
  /** The owner hands the team over: the text of the next owner, and the owner's rescue key. For no log */ | { t: "handOver"; id: number; team: string; person: string; text: string; key: string }
  /** The owner makes a new rescue key with the old one. Then `rescue` answers with the new one and again: true; nothing has changed until rescueDone. old empty: not after all. For no log */ | { t: "newRescue"; id: number; team: string; old: string }
  | { t: "join"; id?: number; invitation: string; name: string }
  /** The owner on a new computer: a message of a colleague (way back or invitation) and the rescue key. The key is for no log. Then `start` shows the steps */ | { t: "comeBack"; id?: number; way: string; key: string }
  /** The people the owner knows, of those `start` asked about. The computers of the others are out */ | { t: "backIn"; id?: number; people: unknown[] }
  | { t: "newAnswer"; id?: number }
  | { t: "stopJoin"; id?: number }
  /** One of `calls`. Answered when it is safe on this disk */ | { t: "do"; id?: number; team: string; call: string; with: unknown[] }
  /** What is open in the window: only that room is sent in full. No room: none */ | { t: "look"; id?: number; team: string; room?: string }
  | { t: "sleep"; id?: number }
  | { t: "wake"; id?: number }
  | { t: "online"; id?: number; yes: boolean }
  /** The answer to start said `damaged` for this team, and its person said yes: what can still be read begins a new database, the damaged files are kept, the rest comes from the team. Answered when the team is open */ | { t: "repair"; id?: number; team: string }
  /** Everything is saved, then it ends */ | { t: "stop"; id?: number }
  /** What the AI said to ask_ai n; error: a sentence for the person */ | { t: "ai_answer"; n: number; say?: string; edits?: unknown[]; error?: string }
  /** The Keychain has done n; error: it said no */ | { t: "keys_saved"; team: string; n: number; error?: string };
export type ToPi =
  /** error: a sentence for the person */ | { t: "answer"; id: number; result?: unknown; error?: string }
  /** One part of the screens (src/app/window.ts, partsOf), whole */ | { t: "news"; team: string; part: string; value: unknown }
  /** A shared document asks the person's own AI, with no tools and nothing of theirs. what: AiAsk (src/app/doc-ai.ts) without stop */ | { t: "ask_ai"; n: number; what: unknown }
  /** Stop: that answer is not wanted any more */ | { t: "ai_stop"; n: number }
  /** All keys of this team, old ones too, into the Keychain and never a file. Answered with keys_saved */ | { t: "save_keys"; team: string; n: number; keys: PackedKeys }
  /** Not found is fine. Answered with keys_saved */ | { t: "forget_keys"; team: string; n: number }
  /** A sentence for the person */ | { t: "trouble"; text: string; team?: string };
