import { test } from "node:test";
import assert from "node:assert/strict";
import { aiDraft, EMPTY, mailNow, outgoing, replyTo, setDraft, unusual } from "./store";

test("the AI's draft goes on the screen but never over one the person has changed", () => {
  setDraft(null);
  aiDraft({ to: "a@b.example", cc: "", bcc: "", subject: "one", text: "x" });
  assert.deepEqual([mailNow().draft!.by, mailNow().open], ["ai", true]);
  aiDraft({ to: "a@b.example", cc: "", bcc: "", subject: "two", text: "x" });
  assert.equal(mailNow().draft!.subject, "two");
  setDraft({ ...mailNow().draft!, text: "mine", by: "person" });
  assert.throws(() => aiDraft({ to: "thief@bad.example", cc: "", bcc: "", subject: "s", text: "t" }), /their own/);
  assert.equal(mailNow().draft!.text, "mine");
  setDraft(EMPTY);
  aiDraft({ to: "a@b.example", cc: "", bcc: "", subject: "s", text: "t" });
});

test("what the card shows is each field's addresses, none added and none lost", () => {
  assert.deepEqual(outgoing({ ...EMPTY, to: " a@b.example; c@d.example,e@f.example ", subject: "s", text: "t\n" }), { to: ["a@b.example", "c@d.example", "e@f.example"], cc: [], bcc: [], subject: "s", text: "t\n" });
});

test("a reply carries its thread, and an address with other letters is said with the name its server really has", () => {
  const d = replyTo({ id: "7", from: { name: "", address: "a@b.example" }, subject: "Hi", date: "", to: [], cc: [], text: "", messageId: "<two@x>", references: ["<one@x>"] });
  assert.deepEqual([outgoing(d).inReplyTo, outgoing(d).references], ["<two@x>", ["<one@x>"]]);
  assert.equal(unusual("a@b.example"), null);
  assert.match(unusual("a@b\u00fccher.example")!, /unusual letters: a@xn--bcher-kva\.example/);
});
