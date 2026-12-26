import { useEffect, useMemo } from "react";
import type { Turn } from "../chatState";
import { Button } from "../kit/parts";
import { draftFrom } from "./model";
import { showJobs } from "./view";
import { offerWork } from "./offer";
import { lastDone } from "../shell/workDone";
import "./jobs.css";

/** Under a piece of finished work: keep it as a job that can be run again. Nothing is saved before the person has read it. */
export function DoEveryTime({ turns, folder, projectId }: { turns: Turn[]; folder: string | null; projectId: string }) {
  const done = useMemo(() => lastDone(turns, folder), [turns, folder]), finished = done !== null && !done.stopped;
  const save = () => showJobs({ kind: "new", job: draftFrom(turns, folder, projectId, crypto.randomUUID(), Date.now()) });
  // The finished thing beside the chat has the same button.
  useEffect(() => (finished ? offerWork(save) : undefined));
  return finished && <div className="jobs-offer" data-added=""><Button dense quiet onClick={save}>Do this every time</Button></div>;
}
