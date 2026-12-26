import { useState, type ReactNode } from "react";
import { genericRenderer } from "./vendor/omp-tool-view/collab-web/src/tool-render/generic";
import { Output } from "./vendor/omp-tool-view/collab-web/src/tool-render/parts";
import type { ToolResultLike } from "./vendor/omp-tool-view/collab-web/src/tool-render/types";
import { toolIntentLabel } from "./vendor/omp-tool-view/wire/src/index";
import type { StepTool } from "./steps";

type State = StepTool["state"];
/** A verb while the step runs, when it is done, and after "Could not". */
const did = (state: State, running: string, done: string, plain: string, what: string): string => `${state === "running" ? running : state === "done" ? done : `Could not ${plain}`} ${what}`;
const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().replace(/\s+/g, " ") : null);
const with_ = (what: string, more: string | null): string => (more ? `${what}: ${more}` : what);

const SCANNED: Record<string, string> = { repository: "the whole project", scoped_path: "a part of the project", ref_diff: "the changes between two versions", working_tree: "the changes that are not saved in Git yet" };
const SCAN: Record<string, (state: State, args: Record<string, unknown>) => string> = {
  preflight: (state, args) => { const what = SCANNED[String(args.target_kind)]; return did(state, "Planning", "Planned", "plan", `a security scan${what ? ` of ${what}` : ""}`); },
  start: (state) => did(state, "Starting", "Started", "start", "a security scan"),
  status: (state) => did(state, "Looking", "Looked", "see", state === "failed" ? "how a security scan is going" : "at how a security scan is going"),
  cancel: (state) => did(state, "Stopping", "Stopped", "stop", "a security scan"),
  validate: (state) => did(state, "Noting", "Noted", "note", "whether a finding of a security scan is real"),
  cloud_scans: (state) => did(state, "Listing", "Listed", "list", "the security scans in the cloud"),
  cloud_start: (state) => did(state, "Starting", "Started", "start", "a security scan in the cloud"),
  cloud_status: (state) => did(state, "Looking", "Looked", "see", state === "failed" ? "how a security scan in the cloud is going" : "at how a security scan in the cloud is going"),
  cloud_pull: (state) => did(state, "Fetching", "Fetched", "fetch", "the findings of a security scan in the cloud"),
};

const LINES: Record<string, (state: State, args: Record<string, unknown>, details: Record<string, unknown>) => string | null> = {
  // The lesson is kept first, so when it failed with a skill in it the lesson may stand.
  learn: (state, args) => state === "failed" && args.skill ? "Not all of this was kept" : with_(did(state, "Keeping", "Kept", "keep", "for later"), text(args.memory)),
  manage_skill: (state, args) => {
    const what = `the skill${text(args.name) ? ` "${text(args.name)}"` : ""}`;
    return args.action === "create" ? with_(did(state, "Writing", "Wrote", "write", what), text(args.description)) : args.action === "update" ? with_(did(state, "Changing", "Changed", "change", what), text(args.description))
      : args.action === "delete" ? did(state, "Removing", "Removed", "remove", what) : null;
  },
  checkpoint: (state, args) => with_(did(state, "Marking", "Marked", "mark", "a place to come back to"), text(args.goal)),
  rewind: (state, args) => with_(`${did(state, "Going", "Went", "go", "back to the marked place")}${text(args.report) ? ", with" : ""}`, text(args.report)),
  memory_edit: (state, args, details) => {
    if (state === "done" && details.status === "not_found") return "That memory was not found";
    if (state === "done" && details.status === "not_editable") return "That memory can only be read, so it was not changed";
    return args.op === "update" ? with_(did(state, "Changing", "Changed", "change", `a memory${text(args.content) ? " to" : ""}`), text(args.content)) : args.op === "forget" ? did(state, "Forgetting", "Forgot", "forget", "a memory")
      : args.op === "invalidate" ? did(state, "Marking", "Marked", "mark", "a memory as out of date") : null;
  },
  context_notes: (state, args) => (args.text === "" ? did(state, "Clearing", "Cleared", "clear", "its own notes") : typeof args.text === "string" ? with_(did(state, "Writing", "Wrote", "write", "down for itself"), text(args.text)) : did(state, "Reading", "Read", "read", "its own notes")),
  security_scan: (state, args) => SCAN[String(args.action)]?.(state, args) ?? null,
};

/** What a step did, in one plain line, for the tools the engine has no view for (its own line is the call as JSON). Null for every other tool, and for a call it does not know. */
export function plainLine(name: string, state: State, args: unknown, result?: ToolResultLike): string | null {
  const record = (value: unknown) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {});
  return Object.hasOwn(LINES, name) ? LINES[name](state, record(args), record(result?.details)) : null;
}

/** What a call asks for, whole: one line for each thing, as it stood there while the AI wrote it (projector.rs `draft_text`). */
const asked = (value: object, pad = ""): string => (Array.isArray(value) ? value.map((v: unknown) => (v && typeof v === "object" ? asked(v, pad) : `${pad}- ${String(v)}`))
  : Object.entries(value).map(([k, v]: [string, unknown]) => (v && typeof v === "object" ? `${pad}${k}:\n${asked(v, `${pad}  `)}` : typeof v === "string" && v.includes("\n") ? `${pad}${k}:\n${v}` : `${pad}${k}: ${String(v)}`))).join("\n");

/** The step of such a tool, in the frame of the engine's other steps (vendor ToolView.tsx): the plain line, under it all that was asked and the engine's own view of what came back. */
export function PlainStep({ name, line, args, result, state, partial, intent, defaultOpen }: { name: string; line: string; args: unknown; result?: ToolResultLike; state: State; partial?: string; intent?: string; defaultOpen: boolean }): ReactNode {
  const [open, setOpen] = useState(defaultOpen);
  const failed = result?.isError === true, reason = intent?.trim() ? toolIntentLabel(intent.trim()) : undefined;
  const call = args && typeof args === "object" ? asked(args) : "";
  return (
    <div className={`tv-card${failed ? " tv-card--error" : ""}`}>
      <button type="button" className="tv-head" aria-expanded={open} title={reason} onClick={() => setOpen((o) => !o)}>
        {state === "running" ? <span className="tv-spin" aria-label="running" /> : <span className={`tv-status tv-status--${failed ? "err" : result ? "ok" : "pending"}`} aria-hidden="true" />}
        <span className="tv-name">{name}</span>
        <span className="tv-sum"><span>{line}</span></span>
        <span className="tv-chev" aria-hidden="true" />
      </button>
      {open && <div className="tv-body">{reason && <div className="tv-intent">{reason}</div>}{call && <Output text={call} variant="code" maxLines={12} title="args" />}{genericRenderer.Body && <genericRenderer.Body name={name} args={{}} result={result} running={state === "running"} />}</div>}
      {partial && <pre className="tv-partial">{partial.length > 2048 ? `…${partial.slice(-2048)}` : partial}</pre>}
    </div>
  );
}
