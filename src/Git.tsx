import { humanErrorOr } from "./humanError";
import { useCallback, useEffect, useState } from "react";
import { noteShown, pressFor } from "./answerTrace";
import { AskFirst } from "./kit/AskFirst";
import { Badge, Button, Field, Notice, State, TextArea, Tick } from "./kit/parts";
import "./pages.css";
import { type GitChange, type GitElsewhere, type GitPrograms, type GitStatus, allowGitPrograms, gitBranch, gitCommit, gitDiff, gitDiscard, gitElsewhere, gitGet, gitLook, gitPrograms, gitSend, gitStage, gitStatus, gitUnstage } from "./ipc";
import { Select } from "./kit/Select";

const WORD: Record<string, string> = { M: "modified", A: "added", D: "deleted", R: "renamed", "?": "new", U: "conflict", T: "type changed" };

/** What Discard does to this very file, asked before it does it: a file of the last commit goes back, a new one goes to the Trash. */
export function discardQuestion(c: GitChange): { question: string; yes: string } {
  if (!c.isNew) return { question: `Put ${c.path} back as it was in the last commit? Your changes since then are lost.`, yes: "Yes, put it back" };
  return c.was
    ? { question: `Move ${c.path} to the Trash, and put ${c.was} back as it was in the last commit?`, yes: "Yes, do both" }
    : { question: `Move ${c.path} to the Trash?`, yes: "Yes, move it" };
}

export function Diff({ text, label = "What changed in this file" }: { text: string; label?: string }) {
  return <pre className="p-diff" tabIndex={0} aria-label={label} data-testid="git-diff">{text.split("\n").map((l, i) => <div key={i} className={l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : l.startsWith("@@") ? "hunk" : ""}>{l || " "}</div>)}</pre>;
}

const commits = (n: number) => `${n} commit${n === 1 ? "" : "s"}`;
/** How this branch stands to its copy elsewhere, in a sentence. */
export function standsTo(e: GitElsewhere): string {
  if (!e.remote) return "This folder has no copy elsewhere yet. Ask the AI to connect it to one, on GitHub for example.";
  if (!e.upstream) return e.ahead ? `This branch was never sent. It has ${commits(e.ahead)} that ${e.ahead === 1 ? "is" : "are"} only here.` : "This branch was never sent.";
  const parts = [e.ahead && `${commits(e.ahead)} only here`, e.behind && `${commits(e.behind)} only there`].filter(Boolean);
  return parts.length ? `${parts.join(", ")}.` : "Both are the same, as far as was looked last.";
}
export const sendQuestion = (e: GitElsewhere, branch: string): string => `Send ${commits(e.ahead)} of the branch ${branch} to ${e.address ?? e.remote}? Everyone who can see it there will see ${e.ahead === 1 ? "it" : "them"}.`;

/** The branches, and sending to and getting from the copy elsewhere. */
function Elsewhere({ e, branch, off, act, projectId }: { e: GitElsewhere; branch: string | null; /** The AI works in these files, or one of these is being done. */ off: boolean; act: (f: () => Promise<unknown>, done: string) => void; projectId: string }) {
  const [name, setName] = useState<string | null>(null);
  return (
    <section className="k-stack" data-added="" data-testid="git-elsewhere" aria-label="Branches and the copy elsewhere">
      <div className="p-find"><Select label="Branch" value={branch ?? ""} disabled={off} choices={(branch && !e.branches.includes(branch) ? [branch, ...e.branches] : e.branches).map((b) => ({ id: b, label: b }))} onChange={(b) => act(() => gitBranch(projectId, b, false), `Now on ${b}.`)} />
        {name === null && <Button dense quiet disabled={off} onClick={() => setName("")}>New branch</Button>}</div>
      {name !== null && <form className="p-find" onSubmit={(x) => { x.preventDefault(); const n = name.trim(); if (n) { act(() => gitBranch(projectId, n, true), `Made ${n}, and now on it.`); setName(null); } }}>
        <Field label="Name of the new branch" labelHidden placeholder="Name of the new branch" autoFocus spellCheck={false} value={name} onChange={setName} /><Button dense type="submit" disabled={off || !name.trim()}>Make it</Button><Button dense quiet onClick={() => setName(null)}>Leave it</Button></form>}
      {branch && <p className="k-says">{e.address && <><strong>{e.address}</strong> </>}{standsTo(e)}</p>}
      {branch && e.remote && <div className="k-actions">
        <Button dense disabled={off} onClick={() => act(() => gitLook(projectId), "Looked.")}>Look what is new there</Button>
        {e.behind > 0 && <Button dense disabled={off} onClick={() => act(() => gitGet(projectId), "You have what was new there.")}>Get {commits(e.behind)}</Button>}
        {e.ahead > 0 && !off && <AskFirst label={`Send ${commits(e.ahead)}`} question={sendQuestion(e, branch)} yes="Yes, send" no="Not now" onYes={() => act(() => gitSend(projectId, e.ahead), "Sent.")} />}
      </div>}
      
    </section>
  );
}

const SHOWN = "git-programs";

/** A folder that came as a whole can bring a Git that starts programs. They are shown before anything of it is used, a mere look included. */
function Programs({ projectId, found, onYes }: { projectId: string; found: GitPrograms; onYes: () => Promise<void> }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => noteShown(SHOWN), [found.fingerprint]);
  const yes = async () => {
    setError(null);
    try { await allowGitPrograms(projectId, found.fingerprint, pressFor(SHOWN)); } catch (e) { setError(humanErrorOr(e, "Git could not do that. Try again.")); }
    await onYes();
  };
  return (
    <section className="k-stack p-wide" data-testid="git-programs" data-added="" aria-label="Programs of this folder's Git">
      <h3>The Git of this folder starts programs of its own</h3>
      <p>They run on your computer as soon as Git is used here, also when it only looks what changed. If you set them up yourself, or your team did, say yes. If the folder came from somebody you don't know, don't.</p>
      <ul>{found.programs.map(([file, what]) => <li key={file}><code>{file}</code>{what && <pre className="p-diff" tabIndex={0} aria-label={`What ${file} starts`}>{what}</pre>}</li>)}</ul>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="k-actions"><Button onClick={() => void yes()}>Use Git here</Button></div>
    </section>
  );
}

/** What changed in the project folder: look at each change, stage or discard it, and commit. */
export function GitScreen({ projectId, working = false }: { projectId: string; working?: boolean }) {
  const [st, setSt] = useState<GitStatus | null>(null);
  const [sel, setSel] = useState<GitChange | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const [amend, setAmend] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<GitPrograms | null>(null);
  const [away, setAway] = useState<GitElsewhere | null>(null), [doing, setDoing] = useState(false);
  const refresh = useCallback(async () => {
    try {
      const asks = await gitPrograms(projectId);
      setPrograms(asks);
      if (asks) return;
      const now = await gitStatus(projectId); setSt(now); if (now.repo) setAway(await gitElsewhere(projectId));
    } catch (e) { setError(humanErrorOr(e, "Git could not do that. Try again.")); }
  }, [projectId]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    setDiff(null);
    if (!sel) return;
    let live = true; // the answer about the file chosen before is not this one's
    gitDiff(projectId, sel.path, sel.staged, sel.kind === "?").then((d) => { if (live) setDiff(d); }, (e) => { if (live) setDiff(String(e)); });
    return () => { live = false; };
  }, [sel, projectId]);
  const act = async (f: () => Promise<unknown>, done?: string) => {
    setError(null); setNote(null);
    try { await f(); if (done) setNote(done); } catch (e) { setError(humanErrorOr(e, "Git could not do that. Try again.")); }
    await refresh();
  };
  const there = (f: () => Promise<unknown>, done: string) => { setDoing(true); void act(f, done).finally(() => { setDoing(false); setSel(null); }); };
  if (programs) return <Programs projectId={projectId} found={programs} onYes={refresh} />;
  if (!st) return error ? <Notice kind="error" actions={<Button dense onClick={() => { setError(null); void refresh(); }}>Try again</Button>}>{error}</Notice> : <State kind="loading" title="Checking…" rows={4} />;
  if (!st.repo) return <div data-testid="git-none"><State kind="empty" title="This folder is not a Git repository, so there is nothing to track yet."><span>Ask the AI to run <code>git init</code> if you want to.</span></State></div>;
  const staged = st.changes.filter((c) => c.staged), unstaged = st.changes.filter((c) => !c.staged);
  const same = (a: GitChange | null, b: GitChange) => a?.path === b.path && a.staged === b.staged;
  const row = (c: GitChange) => (
    <div key={`${c.staged}${c.path}`} className={same(sel, c) ? "git-row on" : "git-row"}>
      <button type="button" className="git-name" aria-current={same(sel, c) || undefined} onClick={() => setSel(c)} title={c.path}>{c.path}</button>
      <Badge>{WORD[c.kind] ?? c.kind}</Badge>
      {c.staged
        ? <Button dense onClick={() => void act(() => gitUnstage(projectId, [c.path]))}>Unstage</Button>
        : <><Button dense onClick={() => void act(() => gitStage(projectId, [c.path]))}>Stage</Button>
          <AskFirst quiet label="Discard" {...discardQuestion(c)} no="Keep it" onYes={() => { if (same(sel, c)) setSel(null); void act(() => gitDiscard(projectId, c.path)); }} /></>}
    </div>
  );
  return (
    <div className="git p-wide" data-testid="git">
      <p className="p-head"><strong>{st.branch ?? "(no branch)"}</strong><span>{st.changes.length === 0 ? "nothing changed" : `${st.changes.length} change${st.changes.length === 1 ? "" : "s"}`}</span></p>
      {working && <Notice>The AI is working. Branches, sending and getting wait until it is done.</Notice>}
      {away && <Elsewhere key={projectId} e={away} branch={st.branch} off={working || doing} act={there} projectId={projectId} />}
      <div className="git-both">
        <section aria-label="Not staged"><h3>Not staged ({unstaged.length}) {unstaged.length > 0 && <Button quiet dense onClick={() => void act(() => gitStage(projectId, unstaged.map((c) => c.path)))}>Stage all</Button>}</h3>
          {unstaged.map(row)}{unstaged.length === 0 && <p className="k-says" data-added="">Nothing waits here.</p>}</section>
        <section aria-label="Staged"><h3>Staged ({staged.length}) {staged.length > 0 && <Button quiet dense onClick={() => void act(() => gitUnstage(projectId, staged.map((c) => c.path)))}>Unstage all</Button>}</h3>
          {staged.map(row)}{staged.length === 0 && <p className="k-says" data-added="">What you stage goes into the next commit.</p>}</section>
      </div>
      <section className="git-what" aria-label="What changed">{sel ? <><h3>{sel.path} <span className="k-says">{sel.staged ? "staged" : "not staged"}</span></h3>{diff === null ? <State kind="loading" title="Reading what changed…" rows={2} /> : <Diff text={diff} />}</> : <p className="k-says">Choose a file to see what changed.</p>}</section>
      <section className="git-commit k-stack"><h3>Commit</h3>
        <TextArea rows={3} label="Commit summary" labelHidden aria-label="Commit summary" placeholder="Summary of the change" value={msg} onChange={setMsg} />
        <Tick on={amend} onChange={setAmend}>Amend the previous commit</Tick>
        <div className="k-actions"><Button ink disabled={staged.length === 0 && !amend} onClick={() => void act(async () => { const r = await gitCommit(projectId, msg, amend); setMsg(""); setAmend(false); setSel(null); setNote(`Committed ${r}`); })}>Commit {staged.length} file{staged.length === 1 ? "" : "s"}</Button></div>
        {note && <Notice>{note}</Notice>}
        {error && <Notice kind="error">{error}</Notice>}
      </section>
      {st.recent.length > 0 && <section><h3>Recent</h3>{st.recent.map((r) => { const [id, ...words] = r.split(/\s+/); return <p className="git-past" key={r}><code>{id}</code> {words.join(" ")}</p>; })}</section>}
    </div>
  );
}
