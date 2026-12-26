import assert from "node:assert/strict";
import test from "node:test";
import { insertMentions, mentionFor } from "./attachLogic";

test("a file inside the workspace is mentioned by its short path, one outside by its full path, and a name with a space is quoted", () => {
  const root = "/Users/a/Documents/Reports";
  assert.equal(mentionFor("/Users/a/Documents/Reports/notes.txt", root), "@notes.txt");
  assert.equal(mentionFor("/Users/a/Documents/Reports/data/Q4 results.xlsx", root), '@"data/Q4 results.xlsx"');
  assert.equal(mentionFor("/Users/a/Desktop/plan.pdf", root), "@/Users/a/Desktop/plan.pdf");
  assert.equal(mentionFor("/Users/a/My Files/plan.pdf", root), '@"/Users/a/My Files/plan.pdf"');
  assert.equal(mentionFor("C:\\Users\\a\\Reports\\notes.txt", "C:\\Users\\a\\Reports"), "@notes.txt");
  assert.equal(mentionFor("/Users/a/Documents/ReportsOld/x.txt", root), "@/Users/a/Documents/ReportsOld/x.txt", "a folder that merely starts with the same letters is outside");
  assert.equal(mentionFor("/x/y.txt", null), "@/x/y.txt");
});

test("mentions are added after what is already typed, one space apart, ready for the next word", () => {
  assert.equal(insertMentions("", ["/w/a.txt", "/w/b.txt"], "/w"), "@a.txt @b.txt ");
  assert.equal(insertMentions("Summarise", ["/w/a.txt"], "/w"), "Summarise @a.txt ");
  assert.equal(insertMentions("Summarise ", ["/w/a.txt"], "/w"), "Summarise @a.txt ");
  assert.equal(insertMentions("x", [], "/w"), "x");
});
