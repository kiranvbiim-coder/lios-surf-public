import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactElement } from "react";
import { brand } from "../brand";
import type { Turn } from "../chatState";
import { useExpandAll } from "../expandAll";
import { PictureBox, StepPicture } from "../StepFiles";
import { pictureRefs } from "../stepFilesLogic";
import { StepLight } from "./StepLight";
import { about, blockTitle, cameBack, staysInSight, type WebKind } from "./webSteps";
import "./stepBlock.css";

/** From so many on they are one block. Two rows are no higher than the block would be, and stand as they always did. */
const MANY = 3;

/** Searches, pages read or browser steps that follow each other, as one block: what was asked in one line, and opened every step as it is. Fewer than `MANY` are only their steps. They stand in the same
 *  box as the block does, so when one more comes the others are not drawn anew and stay in sight if somebody opened one of them. */
export function StepBlock({ kind, steps, projectId, draw }: { kind: WebKind; steps: Turn[]; projectId: string | null; draw: (step: Turn) => ReactElement }) {
  const all = useExpandAll(), [asked, setAsked] = useState({ open: all.open, turn: all.turn });
  const many = steps.length >= MANY, open = asked.turn === all.turn ? asked.open : all.open;
  const tools = steps.map((s) => s.tool!), runs = tools.filter((t) => t.state === "running"), missed = tools.filter((t) => !cameBack(t)).length;
  const shown = many && !open ? steps.filter((s) => staysInSight(s.tool!)) : steps, folded = steps.filter((s) => !shown.includes(s));
  const since = runs.length ? Math.min(...runs.map((t) => t.startedAt ?? Infinity)) : Infinity;
  const state = runs.length ? "running" : missed === steps.length ? "failed" : missed ? "some" : "done";
  // Who opened a step wants to see it, also once it is one of many. A step that opens itself presses its own header (StepView.tsx): that is nobody's wish.
  const pressed = (e: MouseEvent) => {
    if (!e.isTrusted) return;
    const head = (e.target as Element).closest(".tv-head");
    if (!many && head) setAsked({ open: head.getAttribute("aria-expanded") !== "true" || e.currentTarget.querySelectorAll('.tv-head[aria-expanded="true"]').length > 1, turn: all.turn });
  };
  // The header comes above steps that somebody reads, and gets another height when a line of it goes: the chat moves by as much as they were pushed. A chat that follows its end goes there anyway.
  const own = useRef<HTMLDivElement>(null), was = useRef({ many, over: 0, open, wide: 0 });
  useLayoutEffect(() => {
    if (!many) { was.current = { many, over: 0, open, wide: 0 }; return; }
    const block = own.current!, first = block.querySelector(":scope > .stepblock-steps"), box = block.closest(".scroll");
    const at = block.getBoundingClientRect(), before = was.current, over = first ? first.getBoundingClientRect().top - at.top : 0, by = over - before.over;
    was.current = { many, over, open, wide: at.width };
    // Pressed by the person, the header stays under the hand; in another width it is the whole chat that holds its place (readingPlace.ts).
    const pushed = by !== 0 && open && first && box && (!before.many || (before.open && before.wide === at.width)) && at.top < box.getBoundingClientRect().bottom;
    if (pushed && (by > 0 || box.scrollHeight - box.scrollTop - box.clientHeight > 2)) box.scrollBy({ top: by, behavior: "instant" });
  });
  return (
    <div ref={own} className="stepblock" data-many={many || undefined} onClickCapture={pressed}>
      {many && (
        <div className="stepblock-card" data-added="" data-testid="step-block" data-kind={kind} data-state={state}>
          {runs.length > 0 && !open && <StepLight since={since === Infinity ? undefined : since} />}
          <button type="button" className="stepblock-head" aria-expanded={open} onClick={() => setAsked({ open: !open, turn: all.turn })}>
            <i className="stepblock-dot" aria-hidden="true" />
            <span className="stepblock-what">
              <span className="stepblock-title">{blockTitle(kind, steps.length, runs.length > 0)}</span>
              {runs.length > 0 && <span className="stepblock-count">{steps.length - runs.length} of {steps.length} finished</span>}
              {missed > 0 && <span className="stepblock-count missed">{missed} did not work</span>}
              {!open && <span className="stepblock-about">{brand(tools.map(about).filter(Boolean).join(" · "))}</span>}
            </span>
            <i className="stepblock-chev" aria-hidden="true" />
          </button>
          {kind === "browser" && folded.length > 0 && <Pictures steps={folded} projectId={projectId} />}
        </div>
      )}
      {shown.length > 0 && <div className="stepblock-steps">{shown.map(draw)}</div>}
    </div>
  );
}

/** The pictures of the steps that are folded away: the newest large, those before it small beside each other. Each can be enlarged. */
function Pictures({ steps, projectId }: { steps: Turn[]; projectId: string | null }) {
  const made = steps.flatMap(({ id, tool }) => [
    ...(tool!.images ?? []).map((im, i) => <PictureBox key={`${id}-${i}`} state={{ kind: "ready", src: `data:${im.mimeType};base64,${im.data}` }} alt="Picture from this step" />),
    ...(projectId ? pictureRefs(tool!).map((path) => <StepPicture key={`${id}-${path}`} projectId={projectId} path={path} />) : []),
  ]).reverse();
  return made.length === 0 ? null : <div className="stepblock-pictures"><div>{made[0]}</div>{made.length > 1 && <div className="stepblock-strip">{made.slice(1)}</div>}</div>;
}
