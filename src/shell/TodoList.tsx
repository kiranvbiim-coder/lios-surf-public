import type { SessionView } from "../ipc";

const SIGN = { pending: "○", in_progress: "◐", completed: "●", abandoned: "✕" } as const;
/** The tasks of an opened chat, before the AI has said anything about them in this window. */
export function TodoList({ phases }: { phases: NonNullable<SessionView["todoPhases"]> }) {
  return <div className="stage-in">{phases.map((p) => <section key={p.name} aria-label={p.name}><h2>{p.name}</h2>{p.tasks.map((t, i) => <div key={i} className={`todo ${t.status}`}><span aria-hidden="true">{SIGN[t.status]}</span> {t.content}</div>)}</section>)}</div>;
}
