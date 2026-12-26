// CONTRACT v1: code mirror of CONTRACT.md. Types, constants, rules tables, interfaces. No logic beyond constants.
// If this file and CONTRACT.md disagree, fix the contract first.

export const VERSION = 1 as const;
export const TAG_PREFIX = "LIOSTEAM1/";
export const MAX_RECORD_BYTES = 1024 * 1024;
export const MAX_FRAME_BYTES = 4 * 1024 * 1024;
export const GROUP_COMMIT_MAX_MS = 1000;
export const REFUSED_RING_ENTRIES = 1000;
export const REFUSED_RING_BYTES = 10 * 1024 * 1024;
export const HOLD_MAX_RECORDS = 10_000;
export const HOLD_MAX_BYTES = 64 * 1024 * 1024;
export const STRIKES_TO_CLOSE = 3;
/** A change is closed at a pause, after the longest wait, and at the events of CONTRACT 4.1. */
export const CHANGE_PAUSE_MS = 1000;
export const CHANGE_MAX_OPEN_MS = 5000;
export const DRAFT_SAVE_MS = 250;
export const ORDER_BATCH_MS = 100;
export const ORDER_BATCH_ITEMS = 256;
export const ORDER_MAX_ITEMS = 1000;
export const PRESENCE_MAX_BYTES = 4096;
export const PRESENCE_MAX_PER_SECOND = 10;
/** Counted by each witness on its own computer; not provable from the records (CONTRACT 5.5). */
export const OWNER_NOTICE_DAYS = 14, NOTICE_MIN_OPEN_DAYS = 3, NOTICE_WITNESSES = 2;
/** Undo (CONTRACT 6.4). */
export const WITHDRAW_MAX_TARGETS = 200;
/** A snapshot leaves the last changes of every computer uncovered, so they can still be undone. */
export const SNAPSHOT_LEAVES = 1000;
/** Yjs session numbers per device and document: 1 to this, checked by everyone. */
export const SESSION_MAX = 4096;
export const WITHDRAW_MAX_COUNTER = 1000;
export const KEEP_MAX = 1000;
export const ASSIGNS_MAX = 100;
export const NAME_MAX_CHARS = 80;
export const TEAM_MAX_PEOPLE = 250;
export const PERSON_MAX_DEVICES = 8;
export const TEAM_MAX_DEVICES = 1000;
export const WANT_MAX_POSITIONS = 100, WANT_MAX_SEQS = 1000, WANT_MAX_IDS = 1000;
export const WRAPS_MAX = 1000;
export const DROP_MAX = 20;
export const UNJUDGED_KEYS_PER_SIGNER = 100;
export const JOIN_MAX_BYTES = 64 * 1024;
export const SAS_MAX_ATTEMPTS = 3;

// ---- ids (all base64url, no padding) ----
export type B64 = string;
export type DeviceId = string; // 43 chars: sha256(tag("device") || sign_pub)
export type PersonId = string; // DeviceId of the person's first device
export type TeamId = string; // rid of team_genesis
export type Rid = string; // 43 chars: sha256(tag("rid") || canonical(record with sig))
export type DocId = string; // 22 chars random
export type ScopeId = "team" | string; // "team" or 22 chars random
export type InviteId = string;

export type Role = "owner" | "admin" | "member";
/** `none` is not a level: hiding needs a scope (CONTRACT 2). */
export type Level = "view" | "comment" | "edit";
export const LEVEL_RANK: Record<Level, number> = { view: 1, comment: 2, edit: 3 };

export type ChangeKind = "yjs" | "chat" | "task" | "approval" | "official" | "snapshot" | "meta" | "withdraw";
/** Kinds that apply on receipt, before any keeper number. Typing never waits. */
export const PROVISIONAL_KINDS: readonly ChangeKind[] = ["yjs", "chat", "task", "withdraw"];
export type DocKind = "doc" | "sheet" | "deck" | "table" | "board" | "channel" | "chat" | "project";

// ---- records ----
export interface DeviceKeys { device: DeviceId; sign_pub: B64; box_pub: B64 }
export interface Wrap { to: DeviceId; sealed: B64 } // crypto_box_seal of canonical {team,scope,epoch,key}
export interface RecoveryKey { person: PersonId; sign_pub: B64; box_pub: B64 }
export interface RecoveryWrap { to: B64; sealed: B64 } // to = the recovery key's sign_pub
export interface RecoveryDrop { sign_pub: B64; assigns: Rid[] }
/** `prev` = the previous key under this one, so one key opens the scope's whole history. */
export interface Rekey { epoch: number; kid: B64; wraps: Wrap[]; prev: { kid: B64; ct: B64 }; recovery_wraps?: RecoveryWrap[] }
/** A place in the team's order. */
export interface Position { n: number; id: Rid }
export interface Head { dseq: number; id: Rid }
/** Last change the signer HELD per scope and device. Covered changes are judged as if the removal had not happened. */
export type Upto = Record<ScopeId, Record<DeviceId, Head>>;
export interface Acl { default: Level; people: Record<PersonId, Level> }

interface Common { v: typeof VERSION; sig: B64 }
interface Signed extends Common { team: TeamId; device: DeviceId; /** id of the last order the signer held; the team's id before the first (4.3) */ last: Rid }

export interface TeamGenesis extends Common {
  type: "team_genesis"; name: string;
  owner: DeviceKeys & { person: PersonId; name: string };
  recovery: RecoveryKey; // the owner's own; the second person comes by recovery_set
  epoch1: { kid: B64; wraps: Wrap[]; recovery_wraps: RecoveryWrap[] };
  keeper: DeviceId;
}
export interface Change extends Signed {
  type: "change"; doc: DocId; author: PersonId; scope: ScopeId;
  dseq: number; // from 1, no gaps, per (device, scope)
  dprev: Rid; // previous change of this device in this scope; the team id for the first
  epoch: number; kid: B64; kind: ChangeKind;
  ai?: { name: string };
  ct: B64;
}
export interface OrderItem { id: Rid; scope: ScopeId } // opaque to readers outside the scope
/** items[i] has position n + i; the next order starts at n + items.length. */
export interface Order extends Common { type: "order"; team: TeamId; keeper: DeviceId; term: number; n: number; items: OrderItem[]; prev: Rid }

export interface RecoverySet extends Signed { type: "recovery_set"; add: (RecoveryKey & { accept: B64; rescue_sig: B64 })[]; drop: RecoveryDrop[]; recovery_wraps: RecoveryWrap[] }
export interface Invite extends Signed { type: "invite"; invite_id: InviteId; role: "member" | "admin"; invite_pub: B64; for?: PersonId }
export interface InviteRevoke extends Signed { type: "invite_revoke"; invite_id: InviteId }
/** `accept`: the new computer's own signature for this very adding (CONTRACT 1). */
export interface NewDevice extends DeviceKeys { accept: B64 }
export interface MemberAdd extends Signed { type: "member_add"; person: PersonId; name: string; /** exactly one; every other comes later, by a `device_add` from it */ devices: [NewDevice]; role: "member" | "admin"; invite_id: InviteId; join_proof: B64; wraps: Wrap[] }
export interface DeviceAdd extends Signed { type: "device_add"; person: PersonId; new_device: NewDevice; wraps: Wrap[]; invite_id?: InviteId; join_proof?: B64 }
export interface DeviceRetire extends Signed { type: "device_retire"; old_device: DeviceId; upto: Upto; keep?: Rid[]; stay?: DeviceId[]; assigns?: Rid[] }
export interface MemberRemove extends Signed { type: "member_remove"; person: PersonId; upto: Upto; keep?: Rid[]; stay?: DeviceId[]; rekey: Rekey; drop?: RecoveryDrop[] }
export interface MemberLeave extends Signed { type: "member_leave"; upto: Upto; keep?: Rid[]; drop?: RecoveryDrop[] }
export interface RoleSet extends Signed { type: "role_set"; person: PersonId; role: "member" | "admin" }
export interface ScopeCreate extends Signed { type: "scope_create"; scope: ScopeId; salt: B64; skind: "group" | "project" | "chat"; members: PersonId[]; kid: B64; wraps: Wrap[] }
export interface ScopeAdd extends Signed { type: "scope_add"; scope: ScopeId; person: PersonId; wraps: Wrap[] }
export interface ScopeRemove extends Signed { type: "scope_remove"; scope: ScopeId; person: PersonId; upto: Upto; keep?: Rid[]; rekey: Rekey }
export interface ScopeLeave extends Signed { type: "scope_leave"; scope: ScopeId; person: PersonId; upto: Upto; keep?: Rid[] }
export interface RekeyRecord extends Signed { type: "rekey"; scope: ScopeId; rekey: Rekey; upto: Upto; keep?: Rid[] }
export interface KeyGrant extends Signed { type: "key_grant"; scope: ScopeId; epoch: number; kid: B64; wraps: Wrap[] }
export interface DocCreate extends Signed { type: "doc_create"; doc: DocId; salt: B64; dkind: DocKind; scope: ScopeId; acl: Acl; title_ct: B64 }
export interface AclSet extends Signed { type: "acl_set"; doc: DocId; scope: ScopeId; acl: Acl; upto: Upto }
/** recovery = sign_pub of the recovery key that signed it; absent = signed by the owner's device. */
export interface KeeperAssign extends Signed { type: "keeper_assign"; term: number; keeper: DeviceId; recovery?: B64 }
/** Signed with the owner's own recovery key (`recovery`), not with `device`, which is the new computer. */
export interface OwnerReturn extends Signed {
  type: "owner_return"; turn: number; person: PersonId; new_device: NewDevice; stay?: DeviceId[]; recovery: B64;
  retire: { old_device: DeviceId; upto: Upto; keep?: Rid[]; assigns: Rid[] }[];
  wraps: Wrap[]; rekey: Rekey;
}
/** Signed with the owner's OLD recovery key. After it the old key can do nothing. */
export interface RescueReplace extends Signed { type: "rescue_replace"; turn: number; recovery: B64; next: { sign_pub: B64; box_pub: B64; accept: B64 }; assigns: Rid[]; recovery_wraps: RecoveryWrap[] }
/** CONTRACT 5.5. Starts 14 days' notice; changes nothing by itself. */
export interface OwnerClaim extends Signed { type: "owner_claim"; claim_id: B64; at: Position; new_owner: PersonId; trusted: B64; trusted_sig: B64; rescue: { sign_pub: B64; box_pub: B64; accept: B64 } }
/** recovery present = signed with the owner's own recovery key instead of the device. */
export interface OwnerStop extends Signed { type: "owner_stop"; claim: Rid; recovery?: B64 }
/** Written by a member's LiOS after 14 days counted on its own computer (CONTRACT 5.5). */
export interface ClaimSeen extends Signed { type: "claim_seen"; claim: Rid }
export interface OwnerChange extends Signed { type: "owner_change"; claim: Rid; assigns: Rid[] }
export interface DeviceConfirm extends Signed { type: "device_confirm"; person: PersonId; device_id: DeviceId; scope?: ScopeId }
export interface StandbySet extends Signed { type: "standby_set"; standby: DeviceId }
export interface TermStart extends Signed { type: "term_start"; term: number; keeper: DeviceId; cut: { n: number; id: Rid }; /** changes of the owner in force that the cut leaves out: where each has its number (6.3) */ changes?: { n: number; id: Rid }[] }

export type ControlRecord =
  | RecoverySet | Invite | InviteRevoke | MemberAdd | DeviceAdd | DeviceRetire | MemberRemove | MemberLeave | RoleSet
  | ScopeCreate | ScopeAdd | ScopeRemove | ScopeLeave | RekeyRecord | KeyGrant | DocCreate | AclSet
  | KeeperAssign | OwnerReturn | RescueReplace | OwnerClaim | OwnerStop | ClaimSeen | OwnerChange | DeviceConfirm | StandbySet | TermStart;
export type AnyRecord = TeamGenesis | Change | Order | ControlRecord;
export type RecordType = AnyRecord["type"];

// ---- when a control record takes effect. Who may sign is in CONTRACT 5 (it depends on more than a role). ----
export type Effect = "genesis" | "ordered" | "at_once" | "at_once_if_tightening" | "on_arrival";
export const CONTROL_EFFECT: Record<ControlRecord["type"] | "team_genesis", Effect> = {
  team_genesis: "genesis", recovery_set: "on_arrival", invite: "ordered", invite_revoke: "at_once",
  member_add: "ordered", device_add: "ordered", device_retire: "at_once", member_remove: "at_once",
  member_leave: "at_once", role_set: "at_once_if_tightening", scope_create: "ordered", scope_add: "ordered", scope_remove: "at_once",
  scope_leave: "at_once", rekey: "ordered", key_grant: "on_arrival", doc_create: "ordered",
  acl_set: "at_once_if_tightening", keeper_assign: "at_once", owner_return: "at_once", rescue_replace: "at_once", owner_claim: "ordered", owner_stop: "at_once", claim_seen: "ordered", owner_change: "ordered", device_confirm: "ordered", standby_set: "ordered", term_start: "at_once",
};

// ---- refusals ----
export type RefusalCode =
  | "MALFORMED" | "UNSUPPORTED_VERSION" | "WRONG_TEAM" | "BAD_SIGNATURE" | "NOT_FOR_YOU" | "UNKNOWN_DEVICE"
  | "NOT_MEMBER" | "REMOVED_PRINCIPAL" | "INVITE_INVALID" | "NO_ACCESS" | "ROLE_FORBIDDEN" | "LIMIT" | "BAD_CLIENT" | "BAD_RECIPIENT"
  | "STALE_TERM" | "NOT_KEEPER" | "TERM_UNKNOWN" | "NEEDS_RECORD" | "BAD_CHAIN" | "KEEPER_SPLIT" | "KEEPER_TIE_LOST"
  | "EQUIVOCATION" | "SEQ_GAP" | "NO_KEY" | "DECRYPT_FAILED";
export type RefusalOutcome = "drop" | "hold" | "keep";
export const REFUSAL_RULES: Record<RefusalCode, { outcome: RefusalOutcome; strike?: true }> = {
  MALFORMED: { outcome: "drop", strike: true }, UNSUPPORTED_VERSION: { outcome: "keep" },
  WRONG_TEAM: { outcome: "drop", strike: true }, BAD_SIGNATURE: { outcome: "drop", strike: true },
  NOT_FOR_YOU: { outcome: "drop" }, UNKNOWN_DEVICE: { outcome: "hold" }, NOT_MEMBER: { outcome: "keep" },
  REMOVED_PRINCIPAL: { outcome: "keep" }, INVITE_INVALID: { outcome: "keep" }, NO_ACCESS: { outcome: "keep" },
  ROLE_FORBIDDEN: { outcome: "keep" }, LIMIT: { outcome: "keep" }, BAD_CLIENT: { outcome: "keep", strike: true }, BAD_RECIPIENT: { outcome: "keep" }, STALE_TERM: { outcome: "keep" },
  NOT_KEEPER: { outcome: "drop", strike: true }, TERM_UNKNOWN: { outcome: "hold" }, NEEDS_RECORD: { outcome: "hold" }, BAD_CHAIN: { outcome: "hold" },
  KEEPER_SPLIT: { outcome: "keep" }, KEEPER_TIE_LOST: { outcome: "keep" }, EQUIVOCATION: { outcome: "keep" },
  SEQ_GAP: { outcome: "hold" }, NO_KEY: { outcome: "hold" }, DECRYPT_FAILED: { outcome: "keep" },
};
export interface Refusal { code: RefusalCode; rid?: Rid; from?: DeviceId; detail?: string; seq: number }

// ---- derived state (shape only) ----
export interface MemberState { person: PersonId; name: string; role: Role; devices: DeviceKeys[] }
export interface ControlState {
  team: TeamId; name: string;
  members: Record<PersonId, MemberState>;
  removed: { persons: PersonId[]; devices: DeviceId[] };
  scopes: Record<ScopeId, { members: PersonId[]; creator: PersonId; kind: "team" | "group" | "project" | "chat"; epoch: number; kid: B64; needs_key: boolean }>;
  docs: Record<DocId, { dkind: DocKind; scope: ScopeId; acl: Acl; creator: PersonId }>;
  term: number; keeper: DeviceId; keeper_started: boolean; keeper_split: boolean; standby?: DeviceId;
  order_head: { term: number; n: number; id: Rid };
}

// ---- storage ----
/** A computer's own disk (SQLite). Append-only; commit returns when the bytes are on the disk. */
export interface LocalStore {
  append(rec: Uint8Array): void; // buffered; durable at the next commit or within GROUP_COMMIT_MAX_MS
  commit(): Promise<void>;
  readAll(): AsyncIterable<Uint8Array>; // in append order; opening a damaged store reports it, never repairs silently
  writeAtomic(name: string, bytes: Uint8Array): Promise<void>; // derived caches; all or nothing
  readFile(name: string): Promise<Uint8Array | null>;
  close(): Promise<void>;
}
export interface SharedEntry { path: string; version: string; size: number }
/** The shared medium (Drive first). `lock` is advisory per file and NEVER decides keeper, order or term. */
export interface SharedStorage {
  save(path: string, bytes: Uint8Array): Promise<{ version: string }>; // creates; never overwrites another device's file
  read(path: string): Promise<{ bytes: Uint8Array; version: string } | null>; // may be stale
  list(prefix: string): Promise<SharedEntry[]>; // may be stale
  notice(prefix: string, cb: (e: SharedEntry) => void): () => void; // best effort; may be late, never relied on alone
  lock(path: string, ttlMs: number): Promise<{ release(): Promise<void> } | null>;
}

// ---- transport ----
export type Frame = Uint8Array; // u32 length || canonical JSON message
export interface Connection {
  readonly remote: DeviceId; // verified by the handshake
  send(frame: Frame): Promise<void>;
  onReceive(cb: (frame: Frame) => void): void;
  onClosed(cb: (reason: string) => void): void; // once
  close(reason?: string): Promise<void>;
}
export interface Transport {
  connect(peer: string): Promise<Connection>;
  listen(onConnection: (c: Connection) => void): Promise<{ address: string; stop(): Promise<void> }>;
}
export interface Heads { orders: { term: number; n: number; id: Rid }; seqs: Record<ScopeId, Record<DeviceId, Head>>; loose: Rid[] }
export type Message =
  | { t: "hello"; team: TeamId; device: DeviceId; term: number; heads: Heads }
  | { t: "have"; heads: Heads; /** keys that were handed to this computer and do not open: whoever holds one hands it out again (5) */ lacks?: { scope: ScopeId; kid: B64 }[] }
  | { t: "want"; positions?: [number, number][]; seqs?: { scope: ScopeId; device: DeviceId; from: number; to: number }[]; ids?: Rid[] }
  | { t: "records"; list: AnyRecord[] }
  | { t: "presence"; scope: ScopeId; doc: DocId; device: DeviceId; kid: B64; ct: B64; sig: B64 }
  | { t: "join"; team: TeamId; invite_id: InviteId; person: PersonId; name: string; devices: [NewDevice]; join_proof: B64 }
  | { t: "sas"; step: "commit"; commit: B64 } | { t: "sas"; step: "key"; key: B64 }
  | { t: "join_status"; status: "waiting" | "refused" }
  | { t: "return"; team: TeamId; recovery: B64; devices: NewDevice[]; to: DeviceId; sig: B64 }
  | { t: "ping" } | { t: "pong" }
  | { t: "bye"; reason: string };

// ---- rules every implementation shares ----
/** Gapless: dseq per (device, scope) from 1; order positions per team from 1. */
export const FIRST_DSEQ = 1, FIRST_ORDER_N = 1;
/** Epochs start at 1 per scope. */
export const FIRST_EPOCH = 1;
