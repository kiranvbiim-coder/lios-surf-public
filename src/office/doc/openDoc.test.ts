import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { readDocx, writeDocx } from "./docx";
import { readMarkdown } from "./markdown";
import { normal, openDoc } from "./openDoc";

// Items 18 and 19: neither writer's change is lost, and saving a Word file keeps what did not change.
const words = (blocks: unknown) => JSON.stringify(blocks);
const xmllint = (bytes: Uint8Array) => { for (const [name, part] of Object.entries(unzipSync(bytes))) if (/\.(xml|rels)$/.test(name)) execFileSync("xmllint", ["--noout", "-"], { input: part, stdio: ["pipe", "pipe", "inherit"] }); };

test("the AI does not write over what the person wrote since it read, and Undo takes back only its own", async () => {
  const doc = openDoc(readMarkdown("# Plan\n\nWe pay 12 for lamps, 120 for shelves.\n\nSecond.").blocks.map(normal), "t");
  assert.match(doc.readForAi(), /p2: We pay 12/);
  const person = (find: string, put: string) => doc.replaceText(find, put, "person");
  person("Second", "Mine");
  assert.match(doc.changeText("p3", "AI's", "ai").said, /Left alone/);
  const counted = doc.replaceText("12", "15", "ai");
  assert.match(counted.said, /^Changed 1 place, in p\d+\.$/);
  person("lamps", "lights");
  await counted.undo!();
  assert.match(words(doc.blocks()), /We pay 12 for lights, 120 for shelves\./);
  assert.match(words(doc.blocks()), /Mine/);
  const added = doc.addText("p1", "- one\n- two", "ai");
  assert.equal(doc.blocks()[1]!.type, "bulletList");
  await added.undo!();
  assert.equal(doc.blocks().length, 3);
});

test("a saved Word file keeps unchanged paragraphs byte for byte and is well formed", () => {
  const made = writeDocx(null, readMarkdown("# Title\n\nKeep **me** & <you>\u0001.\n\n1. one\n2. two\n\n| a | b |\n|---|---|\n| 1 | 2 |").blocks.map(normal), normal).bytes;
  xmllint(made);
  // A colour the editor does not show, on the paragraph that will not be touched.
  const files = unzipSync(made);
  files["word/document.xml"] = strToU8(strFromU8(files["word/document.xml"]!).replace("<w:b/>", '<w:b/><w:color w:val="FF0000"/>'));
  const read = readDocx(zipSync(files), normal);
  const doc = openDoc(read.blocks, "t.docx", null, read.source);
  assert.deepEqual(doc.blocks(), read.blocks);
  doc.replaceText("Title", "New $& title", "person");
  const out = writeDocx(read.source, doc.blocks(), normal);
  xmllint(out.bytes);
  assert.match(strFromU8(unzipSync(out.bytes)["word/document.xml"]!), /w:val="FF0000"/);
  assert.match(words(readDocx(out.bytes, normal).blocks), /New \$& title/);
});
