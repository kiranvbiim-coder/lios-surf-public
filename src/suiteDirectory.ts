import { ux } from "./uxText";
/** Pure rules for the Suites directory: what a card says, its one button, the sentences. No window code here. */

export type LicenceWordState = { state: "included" } | { state: "needs-licence" } | { state: "licensed"; until?: string } | { state: "ended"; until?: string };
export interface AvailableSuite {
  id: string; name: string; summary: string; version: string; sizeBytes: number;
  licence: LicenceWordState;
  status: "available" | "on" | "off" | "update";
  installedVersion?: string;
  reaches: { network: string[]; files: string };
  canAdd: boolean; reason?: string;
  /** Free space on this computer and what adding needs; both optional (the host fills them when it knows). */
  freeBytes?: number; needsBytes?: number;
  /** What the person's data for this Suite takes (0 when not installed). */
  dataBytes?: number;
}
export interface Available { suites: AvailableSuite[]; offline: boolean; problem?: string }
export interface AddEvent { stage: "checking-space" | "downloading" | "backing-up" | "verifying" | "unpacking" | "preparing" | "done" | "failed"; done?: number; total?: number; message: string }

export function formatBytes(n: number): string {
  const mb = n / 1048576;
  if (mb >= 1000) return `${Math.round((n / 1073741824) * 10) / 10} GB`;
  return `${mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

export function cardButton(s: AvailableSuite): { label: string; action: "add" | "on" | "off" | "update" | "none"; disabled: boolean } {
  if (s.status === "update") return { label: "Update", action: "update", disabled: !s.canAdd };
  if (s.status === "on") return { label: "Turn off", action: "off", disabled: false };
  if (s.status === "off") return { label: "Turn on", action: "on", disabled: false };
  if (s.licence.state === "needs-licence") return { label: "Needs a licence", action: "none", disabled: true };
  return { label: "Add", action: "add", disabled: !s.canAdd };
}

export function licenceWord(l: LicenceWordState): string {
  switch (l.state) {
    case "included": return "Included";
    case "needs-licence": return "Needs a licence";
    case "ended": return "Licence ended";
    case "licensed": {
      if (!l.until) return "Licensed";
      const [y, m, d] = l.until.split("-").map(Number);
      const month = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" });
      return `Licensed until ${d} ${month} ${y}`;
    }
  }
}

export function diskSentence(needsBytes: number, freeBytes: number | undefined): string {
  const need = formatBytes(needsBytes);
  return freeBytes === undefined ? `This needs about ${need} free.` : `This needs about ${need}; you have ${formatBytes(freeBytes)} free.`;
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0), pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] ?? 0) - (pb[i] ?? 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}
/** "Update" is offered only for a strictly newer version; an older one is a deliberate reinstall (Developer mode). */
export const showsUpdate = (directory: string, installed: string) => compareVersions(directory, installed) > 0;

export function removeQuestion(name: string, dataBytes: number) {
  const choices = dataBytes > 0
    ? [{ id: "keep", label: "Remove, keep my data" }, { id: "delete", label: "Remove and delete my data" }, { id: "cancel", label: "Cancel" }]
    : [{ id: "keep", label: "Remove" }, { id: "cancel", label: "Cancel" }];
  return {
    title: `Remove ${name}?`,
    body: dataBytes > 0 ? `Its programs are deleted. Your data (${formatBytes(dataBytes)}) can be kept (default) or deleted too.` : "Its programs are deleted. It has no data of yours.",
    defaultChoice: "keep" as const, choices,
  };
}

export function progressLine(e: AddEvent): string {
  if (e.stage === "downloading" && e.total) return `Downloading… ${Math.min(100, Math.floor(((e.done ?? 0) / e.total) * 100))}%`;
  return e.message;
}

/** The host already speaks in plain sentences; anything that looks technical is replaced. */
export function failureSentence(message: string, fallback: string = ux.didNotFinish): string {
  const plain = /^[A-Z][^\n]{8,240}[.?]$/.test(message) && !/(os error|\/Users\/|\\\\|Error:|panicked|0x[0-9a-f]+|errno|\{")/i.test(message);
  return plain ? message : fallback;
}

/** The one consent sentence shown before Add: what the Suite can reach, in words. */
export function consentSentence(s: Pick<AvailableSuite, "name" | "reaches">): string {
  const files = s.reaches.files === "project" ? "it reads and changes the files in your open project" : s.reaches.files === "module-data" ? "it keeps its own data on this computer" : "it works in its own folder";
  const net = s.reaches.network.length ? `talks to ${s.reaches.network.join(", ")}` : "does not use the internet";
  // Said as its own words: nothing holds a tool server to them.
  return `${s.name} says ${files} and ${net}. It runs with your rights on this computer. It is checked to be from Limuria before it is turned on.`;
}

/** A directory version older than the installed one can only be put back on purpose, in Developer mode. */
export const olderAvailable = (s: Pick<AvailableSuite, "version" | "installedVersion">) => !!s.installedVersion && compareVersions(s.version, s.installedVersion) < 0;

/** After a remove: where the backup went, in words (empty when nothing was deleted). */
export function removedSentence(name: string, deletedData: boolean, backupPath: string | null): string {
  if (!deletedData) return `Removed ${name}. Your data was kept.`;
  return backupPath ? `Removed ${name} and deleted its data. A backup of your data was saved first, at ${backupPath}.` : `Removed ${name}. It had no data to delete.`;
}

export interface RegistrySettingsView { url: string; trustPath: string; trustPathUsed: boolean }

/** Which keys may sign the directory, in words. A shipping build never uses a file. */
export function registryTrustNote(s: Pick<RegistrySettingsView, "trustPath" | "trustPathUsed">): string {
  if (!s.trustPath) return "Only Limuria's own keys are trusted.";
  return s.trustPathUsed ? "The keys in this file are trusted in place of Limuria's own keys. This is for testing a directory." : "This build ignores this file and trusts only Limuria's own keys.";
}

/** Same rule as the host: https, or this computer for testing. */
export function registryAddressProblem(url: string): string | null {
  const u = url.trim();
  return !u || /^https:\/\//i.test(u) || /^http:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i.test(u) ? null : "The Suite directory address must start with https://.";
}

/** The sentence shown after a finished add or update: the fixed text, plus where the data backup went when there was one. */
export function doneNote(doneText: string, last: AddEvent): string {
  return last.stage === "done" && last.message && last.message !== "Added." ? `${doneText} ${last.message}` : doneText;
}

export const updateLine = (s: Pick<AvailableSuite, "status" | "version" | "installedVersion">): string | null =>
  s.status === "update" && s.installedVersion ? `Update available: ${s.version} (you have ${s.installedVersion}).` : null;
