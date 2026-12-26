import { type Task, arcPath, arcs, ringWords } from "./ringLogic";
import "./ring.css";

/** How far the tasks are: one part of a ring for each task, filled only when the task is really done. From 24 pixels (beside a line of text) to 160. The list of the tasks
 *  stays where it is; this stands beside it. A part changes once, when its task changes; nothing else moves. */
export function Ring({ tasks, size = 96, chosen, onChoose }: { tasks: Task[]; size?: number; chosen?: number | null; onChoose?: (index: number) => void }) {
  const parts = arcs(tasks, size), r = 43, wide = size < 40 ? 13 : size < 90 ? 9 : 6, /* half of the gap that cuts a failed part in two, in degrees */ cut = size < 40 ? 7 : size < 90 ? 4 : 2.6, done = tasks.filter((t) => t.state === "done").length;
  return (
    <span className="ring" data-size={size < 40 ? "small" : size < 90 ? "middle" : "large"} role="img" aria-label={`Tasks: ${ringWords(tasks)}`} ref={(el) => { el?.style.setProperty("--ring", `${size}px`); }}>
      <svg viewBox="-50 -50 100 100" aria-hidden="true" focusable="false">
        {!parts.length && <circle r={r} className="ring-none" />}
        {parts.map((a) => <g key={a.index} data-state={a.state} data-chosen={(chosen != null && chosen >= a.index && chosen < a.index + a.tasks) || undefined} onClick={onChoose ? () => onChoose(a.index) : undefined}>
          <title>{a.tasks > 1 ? `${a.tasks} tasks` : tasks[a.index].name}</title>
          <path d={arcPath(a, r)} strokeWidth={wide} className="ring-way" />
          <path d={arcPath(a, r)} strokeWidth={wide} className="ring-full" />
          {a.state === "running" && <path d={arcPath(a, r)} strokeWidth={wide} className="ring-now" />}
          {a.state === "failed" && <path d={arcPath({ from: (a.from + a.to) / 2 - cut, to: (a.from + a.to) / 2 + cut }, r)} strokeWidth={wide + 2} className="ring-cut" />}
        </g>)}
        {size >= 90 && <circle r={r - wide - 2} className="ring-ticks" pathLength={120} />}
      </svg>
      {size >= 40 && <b aria-hidden="true">{done}<small>/{tasks.length}</small></b>}
    </span>
  );
}
