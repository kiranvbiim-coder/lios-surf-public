// What the messages and tasks screens read and do. The screens know only this file: no keys, records, keepers or network.
// First filled by ui/demo (made-up data, every state); later by an adapter over src/core. CONTRACT 6.5 defines the status words.

export type PersonId = string;
export interface Person { id: PersonId; name: string; here: boolean; away_since?: string; removed?: boolean; about?: string /* tells two people with one name apart: "joined in March" */ }

/** How safe something I wrote is. The words on screen come from one place: ui/words.ts. */
export type SaveState =
  | { at: "drive_full" | "not_saved"; why: string } // still on screen, not on the disk
  | { at: "here" } // this computer only
  | { at: "with"; people: PersonId[] } // also on these people's computers, main computer has not numbered it
  | { at: "everyone" };
/** Why nothing leaves this computer right now. null = all is well, and nothing is shown. */
export type Waiting = null | { kind: "stuck"; waiting: number; ended?: true /* nothing was counted twice: the right of whoever named the main computer is over */; moves?: true /* another computer is the main one now, and would no longer be */ } /* only for the owner: a number was given twice, and nothing more is counted until they put it in order */ | { kind: "update" /* somebody has a newer LiOS, and this one can't read all of it */ } | { kind: "ask_owner"; name?: string; waiting?: number; restored?: true /* this one is the main computer, and came back from a backup */; idle?: true /* the main computer is on, but something waits for it for more than a minute */; yours?: true /* idle: you are the owner */ } | { kind: "removed"; computer?: true /* only this computer, not the person */; only?: true /* and the person has no other one in the team */; back?: true /* somebody came back as this person with the rescue key */; by?: string; left?: true /* by their own wish */ } | { kind: "trouble"; text: string } | { kind: "restored"; damaged?: true /* not a backup: a part of the disk could not be read any more */; missing: number; since: string; go_on: "no" | "alone" | "yes"; not_heard?: string[] /* names of colleagues whose computer has not been on since: going on may cut them off for good */; colleagues?: number /* how many there are in all */; were?: string[] /* others who were in the team when this computer was last on, and whom this old disk does not know; empty: nobody; left out: not known */; finds?: true /* what is missing comes back also after going on */; put_out?: string[] /* this old disk takes them for some of the team, and they were taken out since: going on takes them out again */ } /* from a backup: it catches up first. missing: things it did since that nobody has given back. go_on: may its person go on without them? no: others are in the team and none has answered; alone: this old disk knows nobody else; yes: somebody has given all they have */ | { kind: "forgotten"; were?: string[] /* who was in then and has not been on since */; gave?: string[] /* they were on and gave all they have, and something is still missing */; ask?: { id: PersonId; name: string }[] /* all of that time is here, and it is not sure that nobody of these was taken out at its very end */; over?: true /* it is here and can't count any more */; apart?: number /* the time is back; only things of a private conversation are missing */ } /* on again after a backup; what happened after it is not here, or not all of it */ | { kind: "copied" } /* the folder of another computer, on this one */ | { kind: "offline" } /* this computer has no network */ | { kind: "alone"; name: string; silent?: true; since?: string; folder?: true /* the shared folder works: it carries everything meanwhile */ } /* it has, but nobody of the team can be reached; name: whose computer is the main one */ | { kind: "main_off"; name: string; since: string; waiting: number; silent?: true /* it is on, but LiOS there gives no answer any more */ };

export interface FileView {
  id: string; name: string; bytes: number;
  state: { at: "ready" } | { at: "sending"; done: number } | { at: "waiting" } | { at: "failed"; why: string; retry: boolean } | { at: "elsewhere"; who: string };
}
export interface MessageView {
  id: string; from: PersonId; ai_for?: PersonId; // ai_for: written by the AI, asked by this person
  time: string; /* ISO, for showing only: never for order */ text: string; mentions: PersonId[]; files: FileView[];
  reply_to?: { id: string; from: PersonId; text: string };
  mine?: { save: SaveState; failed?: { why: string; retry: boolean } };
  edited?: boolean; deleted?: boolean; unproven?: boolean; // from a new computer of this person that nobody has confirmed yet
  unreadable?: { ask: PersonId[] }; // private chat on a new computer: the key has not come yet
}
export interface RoomSummary { recent: number; /* higher: something newer was said in it, by the main computer's count, never by a clock */ id: string; kind: "channel" | "private"; grows?: boolean; /* a private group: people can be added, and then read all of it */ name: string; people: PersonId[]; unread: number; mentions_me: boolean; not_sent?: number; left?: "by me" | "removed" /* still readable, nothing new comes */ }
export interface RoomView extends RoomSummary {
  messages: MessageView[]; first_unread?: string; typing: PersonId[]; older: "none" | "more" | "loading" | "elsewhere"; can_write: boolean;
}

export type TaskStatus = "todo" | "doing" | "done";
export interface TaskView { unproven?: boolean;
  id: string; title: string; status: TaskStatus; who?: PersonId; due?: string; /* YYYY-MM-DD */
  notes: string; from?: { room?: string; doc?: string; label: string };
  by?: PersonId; /* who changed it last */ done_at?: string; /* ISO */
  save: SaveState; chosen?: { field: TaskField; by: PersonId; at: string }[]; /* between two values */ others?: OtherValue[]; // written by someone who had not seen the present value: shown until someone chooses
}

export type TaskField = "title" | "status" | "who" | "due" | "notes" | "gone";
export interface OtherValue { field: TaskField; value: string | boolean | null; by: PersonId; here?: boolean /* written on this computer */; now_by?: PersonId /* who set the value that stands */; now_here?: boolean }

/** Every call resolves when the words are safe on this disk, never when others have them. It rejects with a sentence a person can read. */
export interface TeamSource {
  can: { files: boolean; ai: boolean }; // what does not work yet is not offered
  team(): { name: string; colour: number /* 0 to 5, the same on every computer; never without the name beside it */; disputed?: true /* who the owner is, is not settled */; back?: BackNews /* not read yet */ };
  me(): Person;
  people(): Person[];
  waiting(): Waiting;
  mend?(): Promise<void>; // stuck: this computer becomes the main one, and everything gets its number again
  goOn?(still?: PersonId[]): Promise<void>; // restored: without what is missing. forgotten, with `ask`: who of them is still in the team
  moveIn?(other_in_use: boolean): Promise<void>; // copied: beside the other computer, or in its place
  rooms(): RoomSummary[] | "loading" | { failed: string };
  room(id: string): RoomView | "loading" | { failed: string };
  tasks(): TaskView[] | "loading" | { failed: string };
  reopen(room?: string): void; // "try again" after something did not open
  subscribe(changed: () => void): () => void; // called at most once per frame

  send(room: string, m: { text: string; mentions: PersonId[]; files: File[]; reply_to?: string }): Promise<void>;
  retry(room: string, message: string): Promise<void>;
  editMessage(room: string, message: string, text: string): Promise<void>;
  deleteMessage(room: string, message: string): Promise<void>; // people who already have it may keep it: the screen says so
  read(room: string, up_to: string): void;
  typing(room: string): void;
  note(key: string, value?: string): string; // small private notes on this computer (drafts); a value is on the disk within DRAFT_SAVE_MS
  older(room: string): Promise<void>;
  openFile(file: string): Promise<void>;
  cancelFile(file: string): Promise<void>;
  createRoom(r: { kind: "channel" | "private"; name?: string; people: PersonId[] }): Promise<string>;
  leaveRoom(room: string): Promise<void>;

  createTask(t: { title: string; who?: PersonId; due?: string; notes?: string; from?: TaskView["from"] }): Promise<string>;
  changeTask(id: string, change: Partial<Pick<TaskView, "title" | "status" | "due" | "notes">> & { who?: PersonId | null }): Promise<void>;
  deleteTask(id: string): Promise<void>;
  settleTask(id: string, set: Partial<Record<TaskField, string | boolean | null>>): Promise<void>; // the value that stays

  docs?: DocsSource;
}

/** A document in the list. `team`: it belongs to the whole team, whoever joins later too. Else to some people, and more can be added, who then read all of it. */
export interface DocumentRow {
  id: string; title: string; team: boolean; everyone?: true /* for some people at first, then shared with the whole team: whoever joins is added by itself */; by: PersonId; people: PersonId[]; adding?: PersonId[] /* waits for the main computer */;
  here: PersonId[] /* who has it open right now, me included */; recent: number /* as for conversations */; can_write: boolean; can_share: boolean /* add people, take somebody off */; suggestions: number /* of an AI, that nobody has answered */;
  save: SaveState /* of my newest words in it */; left?: "by me" | "removed"; not_shared?: true /* made while it wasn't settled who the owner is: it is only here, and is shared by itself afterwards */; not_added?: number /* own words that will never reach anybody: they are kept here until this person is done with them */; settled?: true /* it can be shared now: that waits only for its window to close or open it anew */; unreadable?: true /* a part can't be opened on this computer yet */;
}
/** What an AI proposes for a document. It changes nothing until a person takes it. */
export interface SuggestionView { id: string; asked: PersonId; ai: string; question: string; say?: string; edits: import("../src/live/blocks.ts").Edit[]; given: string[] /* what the asker had put in by hand, or named, besides the document: only what it is called */; at: string; answer?: { by: PersonId; took: boolean }; unproven?: true }
export interface CaretView { person: PersonId; anchor?: string; head?: string /* JSON, see ui/doc/source.ts Place */; moved: number }
export interface DocumentView extends DocumentRow { carets: CaretView[]; suggested: SuggestionView[]; kept: KeptWords[]; ai: { doing: "reading" | "writing" } | null }
/** `also`: conversations or documents that everybody in this document can read; anything else is refused. `by_hand`: what this person puts in, knowing that everybody here will see what comes out of it. */
export interface AskAi { question: string; part?: string /* a paragraph */; also?: string[]; by_hand?: { label: string; text: string }[] }

/** Words of this person that will never be added, and why. They are on this disk until `done`. */
export interface KeptWords { id: string; words: string; why: string }
/** Bytes are base64url everywhere here: this goes through a pipe or a socket as it is. */
export interface DocWords { kind: "yjs" | "withdraw"; content: string; by: string; ai?: string }
export interface DocRow { id: string; author: PersonId; device: string; kind: "yjs" | "withdraw"; ai?: string; /** left out: it was given before, and only what is known about it has changed. null: it can't be opened */ content?: string | null; says?: "accepted" | "now" | "waiting" | "checking" | "refused"; n?: number; /** how far its writer's computer had the common order */ seen: number; unproven?: true; /** refused, for its writer: a sentence */ why?: string; /** when it came to this computer, to a quarter of an hour */ came?: string }
export interface DocRedo { id: string; content: string; ai?: string }
export interface DocOpening { token: string; /** its name in the records; not the one asked for if it was made before it could be shared */ doc: string; team: string; device: string; person: PersonId; draft?: string; unsigned: { kind: "yjs" | "withdraw"; content: string; ai?: string }[]; /** changes nobody can show, found earlier */ aside: string[] }
export interface DocMore { at: number; more: boolean; device: string; rows: DocRow[]; redo: DocRedo[]; /** given to core, and it will never be signed: they leave the document. Their words are in `kept` already */ gone: { id: string; content: string }[] }
/** For each of the words in turn: it is on this disk (null), or it will never be added, or it could not be saved now. */
export type DocWritten = null | { never: string } | { not_saved: string; full?: true };
/** What the open document needs from this computer's team program (ui/doc/desk.ts is the other end). Whoever opens a document last has it; the window before it is told at its next word. */
export interface DocFeed {
  docOpen(id: string): Promise<DocOpening>;
  docMore(token: string, at: number): Promise<DocMore>;
  docWrite(token: string, words: DocWords[]): Promise<DocWritten[]>; // in this order
  docRedone(token: string, done: string[], words: DocWords[]): Promise<void>;
  docDraft(token: string, draft: string): Promise<void>; // "": nothing is open any more
  docHere(token: string, caret: { anchor: string; head: string } | null): Promise<void>; // also says that the window is still there
  docKeep(token: string, more: KeptWords[], done: string[]): Promise<void>;
  docAside(token: string, ids: string[]): Promise<void>;
  docClose(token: string): Promise<void>;
}
export interface DocsSource extends DocFeed {
  documents(): DocumentRow[] | "loading" | { failed: string };
  document(id: string): DocumentView | "loading" | { failed: string };
  createDocument(d: { title: string; people?: PersonId[] /* none: for the whole team */ }): Promise<string>;
  renameDocument(id: string, title: string): Promise<void>;
  shareDocument(id: string, people: PersonId[] | "team"): Promise<void>;
  takeOffDocument(id: string, person: PersonId): Promise<void>; // what they have stays on their computer: the screen says so
  leaveDocument(id: string): Promise<void>;
  copyDocument(id: string, d: { title: string; people?: PersonId[] }): Promise<string>; // for other people than those who can read this one
  askAi(id: string, ask: AskAi): Promise<{ suggestion?: string; say?: string }>; // say: words for the asker alone, nothing was put into the document
  stopAi(id: string): Promise<void>;
  aiHere?(): boolean; // false: nobody can be asked on this computer
  fresh?(): Record<string, string>; // by token: changes whenever there is something to fetch for an open document
  answerSuggestion(id: string, suggestion: string, took: boolean): Promise<void>; // the words themselves are written by the open document
}

export type Role = "owner" | "admin" | "member";
/** People coming in and going. `asking`: someone who used an invitation; `ready`: both computers have the numbers. */
export interface DoorView { company: string; role: Role; roles: Record<PersonId, Role>; invited: { id: string; name: string; asking: number /* how many use it right now */; crowded?: true /* more asked than have a place: someone who was not meant has it */; moved?: true /* this computer has another address now: the text was made anew and has to be sent again */ }[]; asking: { id: string; name: string; invited_as?: string; ready: boolean; answered?: true /* its answer was pasted here: a place, no proof */ }[]; calling?: { name: string; failed?: true }[] /* someone whose answer was pasted: both computers call each other; failed: not in three minutes, and it goes on */ }
/** One computer of a person. It has no name and no date: nothing in the records says either in a way that can be trusted. */
/** The owner is on a new computer, by the rescue key. `me`: that is said to be me. */
export interface BackNews { id: string; name: string; me?: true; owner?: true /* not that: the team was handed over to them */ }
export interface ComputerView {
  id: string; this_one?: true; main?: true; here: boolean;
  confirmed: boolean; // false: its person (or the owner) has not said yes to it, so what it writes is marked and only adds
  can_confirm?: true; can_remove?: true; can_main?: true | "off"; // only for the owner; off: it could, but not now
  let_in?: { id: string; person: PersonId; confirmed: boolean }[]; // computers it added for OTHER people: ask about them when it is removed
}
/** Two people ask to make someone the owner (CONTRACT 5.5). Shown on every screen of every person until it ends. Dates are this computer's own. */
export interface ClaimView { id: string; by: PersonId[]; owner: PersonId; next: PersonId; since: string; /* first shown here */ earliest: string; /* before this day it cannot take effect */ can_stop: boolean; given?: true /* the owner hands it over: no notice, it only waits for the main computer */; }
/** Leaving the team. `not_yet`: why, and what has to happen first. `waits`: asked for, but nobody of the team has been reached; can still be taken back.
 *  `telling`: it counts here, but nobody of the team has said yet that they know. `out`: over; what is here can now be deleted. */
export type LeaveView = { state: "possible" } | { state: "not_yet"; why: string; here?: string[] /* the owner: may delete it here without leaving; what that means, said before */ } | { state: "waits"; why?: string /* the team is there, but it still can't be done */ } | { state: "telling" } | { state: "out" };
/** The folder that carries the team's records beside the direct lines. `title` and `text`: the main thing about it now, `wrong`: something has to be done. "": all is well. */
export interface FolderView {
  path: string | null; state: "none" | "looking" | "ok" | "away" | "closed" | "read_only" | "full" | "trouble" | "foreign" | "emptied" | "locked" | "reading";
  title: string; text: string; wrong?: true; more: string[];
  people: { id: PersonId; name: string; last: string | null }[]; // everybody else in the team, and when something of theirs was last put in; null: never seen there
  lost: { id: string; text: string }[]; // files nobody has any more: said until the person has read it (lostFile)
  access: { id: PersonId; name: string; text: string }[]; // people who are out and can still open the folder itself; only for the owner and admins (accessTaken)
}
export interface PeopleSource extends TeamSource {
  folder?(): FolderView | undefined; // left out: this window has no part in it
  pickFolder?(): Promise<string | null>; // the system's own window for it; null: closed without choosing
  chooseFolder?(path: string): Promise<void>; leaveFolder?(): Promise<void>; lookInFolder?(): Promise<void>; writeFolderAgain?(): Promise<void>; lostFile?(id: string): Promise<void>; accessTaken?(person: PersonId): Promise<void>;
  leaving(): LeaveView;
  leaveTeam(): Promise<void>; // the screen has asked, and said what it means
  stayInTeam(): Promise<void>; // while it waits
  deleteHere(): Promise<void>; // this team's words and keys on this computer; never a part of leaving
  computers(): Record<PersonId, ComputerView[]>;
  nameMain?(id: string): Promise<void>; // only the owner, and the screen has asked
  confirmComputer(id: string): Promise<void>; // the screen has asked: "Is this really a computer of yours?"
  removeComputer(id: string, also: string[]): Promise<void>; // also: ids out of let_in
  nextOwner?(): Promise<string>; // I am to become the owner: the text for the present one
  handOver?(person: PersonId, text: string, rescue: string): Promise<void>; // the owner; the screen has asked
  newRescue?(old: string): Promise<void>; // the owner, with the old key; the app shows the new one then
  backRead?(id: string): Promise<void> | void; // team().back was read
  claims(): ClaimView[];
  stopClaim(id: string): Promise<void>; // only the owner
  door(): DoorView | "loading";
  wayBack?(): Promise<string>; // for the owner whose computer is gone: where the team is. It opens nothing without the rescue key
  invite(name: string): Promise<string>; // the message to send, a secret between the two
  invitation(id: string): Promise<string>;
  cancelInvite(id: string): Promise<void>;
  look(asking: string): Promise<void>; // the two computers make the numbers
  letIn(asking: string, numbers: string): Promise<void>; // the numbers as they were read aloud
  refuse(asking: string): Promise<void>;
  takeAnswer(text: string): Promise<void>; // what the newcomer's LiOS made when neither could reach the other; resolves when the calling has begun
  removePerson(person: PersonId): Promise<void>;
  setRole(person: PersonId, role: "admin" | "member"): Promise<void>; // only the owner
}
/** Before this computer is in a team. */
/** The owner on the way back with the rescue key. `who`: whom the lost computer let in, for whoever had it may have added somebody. `computers`: the person was there before, only so many computers of theirs came in through it. */
export interface BackView { step: "back"; company: string; state: "asking" | "wrong key" | "finishing" | "who"; /** whose computer the message came from: the team is as that one knows it */ through?: string; /** everybody; `lately`: let in by the lost computer; `computers`: more of theirs that it let in */ people?: { id: PersonId; name: string; lately?: true; computers?: number }[] }
export type StartView = BackView | { step: "choose" } | { step: "asking" | "unreachable" | "entering"; company: string } | { step: "numbers"; company: string; numbers: string } | { step: "failed"; company: string; why: string } | { step: "answer"; company: string; text: string; from?: string; /* who invited */ crowded?: true; /* others took our place; pasted, the answer keeps one */ slow?: true; /* three minutes without a call: said below the text, which stays */ over?: true; /* an hour is past: only a new one helps */ renewed?: true /* the network gave this computer another address: the text sent before leads nowhere */ } | { step: "same_wifi"; company: string; why: string } /* no text would help; LiOS keeps trying */;
export interface StartSource { start(): StartView | null; create(company: string, name: string): Promise<void>; join(invitation: string, name: string): Promise<void>; comeBack?(way: string, key: string): Promise<void>; backIn?(...people: PersonId[]): Promise<void>; newAnswer(): Promise<void>; stopJoin(): Promise<void> }
