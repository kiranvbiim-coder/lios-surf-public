import { thingsToTry } from "../shell/workDone";

/** What a person can press first. With nothing in the folder there are five, each of which works without a file of their own;
 *  otherwise the three about the files that are there. */
export function firstJobs(names: string[]): { text: string }[] {
  const own = thingsToTry(names);
  return names.length ? own : [...own, { text: "Make a monthly budget table with example figures and totals" }, { text: "Write a checklist for moving house and save it here" }];
}
