import assert from "node:assert/strict";
import { test } from "node:test";
import { updateLine, doneNote, registryAddressProblem, registryTrustNote, consentSentence, olderAvailable, removedSentence, type AvailableSuite, cardButton, compareVersions, diskSentence, failureSentence, formatBytes, licenceWord, progressLine, removeQuestion, showsUpdate } from "./suiteDirectory";

const base: AvailableSuite = { id: "finance", name: "LiOS Finance", summary: "Valuation and risk.", version: "0.1.0", sizeBytes: 349_000_000, licence: { state: "included" }, status: "available", reaches: { network: ["data.sec.gov"], files: "none" }, canAdd: true };

test("sizes read like a person says them", () => {
  assert.equal(formatBytes(349_000_000), "333 MB");
  assert.equal(formatBytes(1_395_000_000), "1.3 GB");
  assert.equal(formatBytes(0), "0 MB");
  assert.equal(formatBytes(2_400_000), "2.3 MB");
});

test("the one button follows the state", () => {
  assert.equal(cardButton(base).label, "Add");
  assert.equal(cardButton({ ...base, status: "off", installedVersion: "0.1.0" }).label, "Turn on");
  assert.equal(cardButton({ ...base, status: "on", installedVersion: "0.1.0" }).label, "Turn off");
  assert.equal(cardButton({ ...base, status: "update", installedVersion: "0.1.0", version: "0.2.0" }).label, "Update");
  const needs = cardButton({ ...base, licence: { state: "needs-licence" }, canAdd: false });
  assert.equal(needs.label, "Needs a licence"); assert.equal(needs.disabled, true);
  assert.equal(cardButton({ ...base, canAdd: false, reason: "Offline." }).disabled, true);
});

test("licence words", () => {
  assert.equal(licenceWord({ state: "included" }), "Included");
  assert.equal(licenceWord({ state: "needs-licence" }), "Needs a licence");
  assert.equal(licenceWord({ state: "licensed", until: "2027-03-01" }), "Licensed until 1 March 2027");
  assert.equal(licenceWord({ state: "ended" }), "Licence ended");
});

test("disk sentence names both numbers; says nothing when space is unknown", () => {
  assert.equal(diskSentence(1_395_000_000, 9_000_000_000), "This needs about 1.3 GB; you have 8.4 GB free.");
  assert.equal(diskSentence(1_395_000_000, undefined), "This needs about 1.3 GB free.");
});

test("Update shows only when the directory version is newer than the installed one", () => {
  assert.equal(compareVersions("0.2.0", "0.1.0"), 1);
  assert.equal(compareVersions("0.10.0", "0.9.0"), 1);
  assert.equal(compareVersions("0.1.0", "0.1.0"), 0);
  assert.equal(showsUpdate("0.2.0", "0.1.0"), true);
  assert.equal(showsUpdate("0.1.0", "0.1.0"), false);
  assert.equal(showsUpdate("0.0.9", "0.1.0"), false, "an older directory version is never offered as an update");
});

test("removing asks about the data in words and keeping is the default", () => {
  const q = removeQuestion("LiOS Finance", 2_400_000);
  assert.equal(q.title, "Remove LiOS Finance?");
  assert.equal(q.body, "Its programs are deleted. Your data (2.3 MB) can be kept (default) or deleted too.");
  assert.equal(q.defaultChoice, "keep");
  assert.deepEqual(q.choices.map((c) => c.id), ["keep", "delete", "cancel"]);
  const none = removeQuestion("LiOS Finance", 0);
  assert.deepEqual(none.choices.map((c) => c.id), ["keep", "cancel"]);
  assert.equal(none.body, "Its programs are deleted. It has no data of yours.");
});

test("progress and failures are one plain sentence", () => {
  assert.equal(progressLine({ stage: "downloading", done: 50, total: 200, message: "" }), "Downloading… 25%");
  assert.equal(progressLine({ stage: "verifying", message: "Checking it came from Limuria…" }), "Checking it came from Limuria…");
  assert.equal(failureSentence("Couldn't reach the Suite directory. Check your internet connection and try again."), "Couldn't reach the Suite directory. Check your internet connection and try again.");
  assert.equal(failureSentence("os error 61 at /Users/x"), "That did not finish. Nothing was changed. Try again.");
});

test("consent names what it reaches; older directory versions are a deliberate reinstall", () => {
  assert.equal(consentSentence(base), "LiOS Finance says it works in its own folder and talks to data.sec.gov. It runs with your rights on this computer. It is checked to be from Limuria before it is turned on.");
  assert.match(consentSentence({ ...base, reaches: { network: [], files: "project" } }), /reads and changes the files in your open project and does not use the internet/);
  assert.equal(olderAvailable({ version: "0.1.0", installedVersion: "0.2.0" }), true);
  assert.equal(olderAvailable({ version: "0.2.0", installedVersion: "0.2.0" }), false);
  assert.equal(olderAvailable({ version: "0.1.0" }), false);
});

test("a delete names where the backup is", () => {
  assert.equal(removedSentence("LiOS Finance", false, null), "Removed LiOS Finance. Your data was kept.");
  assert.match(removedSentence("LiOS Finance", true, "/Users/a/Documents/LiOS Finance data backup.zip"), /A backup of your data was saved first, at \/Users\/a\/Documents\/LiOS Finance data backup\.zip\./);
});

test("the directory settings say in words which keys are trusted", () => {
  assert.match(registryTrustNote({ trustPath: "", trustPathUsed: false }), /only Limuria's own keys/i);
  assert.match(registryTrustNote({ trustPath: "/k/trust.txt", trustPathUsed: false }), /ignores this file.*only Limuria's own keys/i);
  assert.match(registryTrustNote({ trustPath: "/k/trust.txt", trustPathUsed: true }), /keys in this file/i);
});

test("an address that is not secure is said in one sentence before it is saved", () => {
  assert.equal(registryAddressProblem("https://suites.example/"), null);
  assert.equal(registryAddressProblem(""), null);
  assert.equal(registryAddressProblem("http://127.0.0.1:8765/"), null);
  assert.match(registryAddressProblem("http://suites.example/") ?? "", /must start with https:\/\//);
  assert.match(registryAddressProblem("suites.example") ?? "", /must start with https:\/\//);
});

test("an update names where the data backup went; a plain add adds nothing", () => {
  assert.equal(doneNote("Added Notes.", { stage: "done", message: "Added." }), "Added Notes.");
  assert.equal(doneNote("Notes is now 0.2.0.", { stage: "done", message: "A backup of your data was saved at /Users/a/Documents/LiOS backups/Notes.zip." }), "Notes is now 0.2.0. A backup of your data was saved at /Users/a/Documents/LiOS backups/Notes.zip.");
});

test("a card says in words when an update is waiting", () => {
  assert.equal(updateLine({ status: "update", version: "0.2.0", installedVersion: "0.1.0" }), "Update available: 0.2.0 (you have 0.1.0).");
  assert.equal(updateLine({ status: "on", version: "0.2.0", installedVersion: "0.2.0" }), null);
  assert.equal(updateLine({ status: "available", version: "0.2.0" }), null);
});
