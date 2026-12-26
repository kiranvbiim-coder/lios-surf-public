// What goes into memory passes the hook first: keys, passwords, codes and card, account or identity numbers are replaced there, the rest is kept.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("./before-tool.js", import.meta.url), "utf8").replace('["LOOKING"]', "[]");
const { default: hook } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
const handlers = [];
hook({ on: (name, f) => { if (name === "tool_call") handlers.push(f); }, appendEntry() {}, sendMessage() {}, registerCommand() {} });
/** The first handler is the memory one; what the tool is then called with. */
const call = (toolName, input) => { const event = { toolName, toolCallId: "c", input: structuredClone(input) }; const said = handlers[0](event, {}); return said?.block ? { block: said.reason } : said?.input ?? event.input; };
const written = (toolName, input) => { const now = call(toolName, input); assert.ok(!now.block, now.block); return now; };
const say = (text) => { const now = call("retain", { items: [{ content: text }] }); return now.block ? now.block : now.items[0].content; };

// The keys are put together here so that no secret scanner takes this file for one that leaks.
const KEY = "api_" + "key=hunter2abc", SK = "sk-" + "abcdefghijklmnop123", RUNKEY = ["q9Xb27", "LmP0sV", "tR4yNc", "E8aHdK", "3uWfJ6gZ"].join(""), NOT = "not kept: it held a password";

test("every door to memory is cleared, the rest is kept, names included", () => {
  assert.deepEqual(written("learn", { memory: `Reports go as PDF. ${KEY}`, context: `From the shop. ${KEY}`, skill: { action: "create", name: `how-${SK}`, description: `Reports. ${KEY}`, body: `Tables. ${KEY}` } }),
    { memory: "Reports go as PDF.", context: "From the shop.", skill: { action: "create", name: "how-hidden", description: "Reports.", body: "Tables." } });
  assert.equal(say(`Likes tables. ${KEY}`), "Likes tables.");
  assert.deepEqual(written("memory_edit", { op: "update", id: "c7ad7a216640ba7f", content: `Likes tables. ${KEY}` }), { op: "update", id: "c7ad7a216640ba7f", content: "Likes tables." });
  for (const action of ["create", "update"]) {
    assert.deepEqual(written("manage_skill", { action, name: "notes", description: `Notes. ${KEY}`, body: `Short. ${KEY}` }), { action, name: "notes", description: "Notes.", body: "Short." });
  }
  assert.deepEqual(call("bash", { command: `echo ${KEY}` }), { command: `echo ${KEY}` }, "other tools are not this block's");
});

test("a sentence with a word of access and a value goes, however it is written", () => {
  for (const text of [
    "My shop login is ravi, password blue42", "shop login ravi / blue42", "password is sunflower", "The password for Gmail is sunflower", "wifi password blue42", "wifi: blue42home",
    "Passwort: Sonne123", "पासवर्ड: blue42", "कड़वर्ड blue42", "கடவுச்சொல்: blue42", 'password = "blue 42 sky"', "pw: blue42", "my pass is blue42", "PIN 1234", "ATM pin 4821", "the code for the door is 4711",
    "OTP 482913", "cvv 123", "p a s s w o r d: blue42", "seed phrase: apple river stone cloud", "password -> blue42", "password – blue42", "use blue42 as the password",
    "**Password:** blue42", "| Password | blue42 |", "passcodes 4711 and 4712", "username ravi, passwrd blue42", "his passwords are blue42 and red99", "PASSWORD：blue42", "pass\u200bword: blue42",
    "password_wifi=blue42", "wifi_password: sunflower", "dbPassword = sunflower", "DB_PASS=sunflower", "pass: sunflower", "passkey is 4711", "locker combination 12-34-56", "safe opens with 4711",
    "alarm code 4711", "door code 4711", "PIN of the card is 4821", "Aadhaar number of Ravi: 234567890123", "voter id ABC1234567", "मेरा पिन 4821", "API key AbCd1234EfGh", "token abcd1234efgh5678",
    "licence key XXXX-1234-ABCD-9988", "locker 2026 and gate 4711", "login 2026", "the code is 1987", "PIN 2001", "password 2026",
  ]) assert.equal(say(text), NOT, text);
  for (const [from, to] of [
    ["password\nblue42", NOT], ["- Password\n- blue42", NOT], ["Password:\n\nblue42", NOT], ["Password. blue42", NOT],
    ["Likes tables. The password is Kite#2024. Reports on Friday.", "Likes tables. Reports on Friday."],
    ["Shop opens at 9.\nThe password:\n\nblue42\nCloses at 6.", "Shop opens at 9.\n\nCloses at 6."],
  ]) assert.equal(say(from), to, from);
  assert.deepEqual(call("learn", { memory: "password is sunflower" }), { block: NOT });
  assert.deepEqual(written("retain", { items: [{ content: "PIN 1234" }, { content: "Likes tables." }] }), { items: [{ content: "Likes tables." }] });
  assert.deepEqual(call("manage_skill", { action: "create", name: "n", description: "d", body: "password is sunflower" }), { block: NOT });
});

test("keys and numbers of cards, accounts and identities go where they stand", () => {
  for (const [from, to] of [
    [`use ${SK} now`, "use [hidden] now"], ["Sends Authorization: Bearer abc.def123456", "Sends Authorization: [hidden]"], ["ssh://bob:s3cret@host/x", "ssh://[hidden]@host/x"],
    ["card 4111 1111 1111 1111 expires", "card [hidden] expires"], ["IBAN GB82 WEST 1234 5698 7654 32 here", "IBAN [hidden] here"], ["account number 004501234567", "account number [hidden]"],
    ["pan abcpe1234f", "pan [hidden]"], ["Aadhar 2345 6789 0123", NOT], [`sends ${RUNKEY} ends`, "sends [hidden] ends"],
  ]) assert.equal(say(from), to, from);
});

test("ordinary ways of working are kept as they are", () => {
  for (const text of [
    "Likes reports short, with a table first.", "Sales sheet is Sales-2026-12.xlsx, updated each Monday.", "PIN code 605001 Puducherry", "Wants the key figures on page 1",
    "The code of the project is in ~/Desktop/shop", "Uses account codes like 4000 for sales in the books", "Token prices: compare Claude and GPT each month", "Pin the first row in every sheet",
    "Login page of the shop should be green", "He passes the report to Anu on Fridays", "Version 2.10.3 of the app, build 1450", "Bill numbers run B-118, B-119", "Works 10 to 18, Monday to Friday",
    "Token: he calls the parking card so", "He likes the access code list sorted by floor", "Cookies: he wants them refused on every site", "Account manager is Anu, meets on 12 01 2026",
    "Report account 2025-2026 is Accounts_2026.xlsx", "Phone 98401 23456 for the shop", "GSTIN 33ABCPE1234F1Z5 stands on every bill", "Bill B-118 of 42000 rupees", "ISBN 9780306406157", "Sheet key: Column A", "Prefers the key figures for 2026 in one table", "Token budget for 2025-2026 is in the plan", "The safe harbour note of 1999",
    "Monthly report is in ~/Desktop/reports, sent on the 3rd.", "Fixed in commit 9f3c2a1b7d8e4f50a6b1c2d3e4f5a6b7c8d9e0f1.", "Session 01a28e27-7b1c-7c3a-9f10-3b2a1c0d9e8f.",
  ]) assert.equal(say(text), text, text);
});

test("a text too long is refused, and the worst signs at the longest length are read at once", () => {
  assert.match(say("a".repeat(20_001)), /longer than 20000 characters/);
  for (const [name, unit] of [["a", "a"], ["digits", "1 "], ["password for", "password for a b c "], ["A1", "A1 "], ["scheme", "a:"], ["flags", "-a"], ["keyed", "key is "], ["account", "account "], ["spaced", "p a "], ["dots", ". "]]) {
    const text = unit.repeat(Math.ceil(20_000 / unit.length)).slice(0, 20_000), from = performance.now();
    say(text);
    assert.ok(performance.now() - from < 100, `${name}: ${Math.round(performance.now() - from)} ms`);
  }
});

test("a file step or a command at the folders of memory is refused", () => {
  for (const [tool, input] of [["write", { path: "~/x/config/agent/memories/mnemopi/banks/a/mnemopi.db", content: "x" }], ["write", { path: "memory://root/a", content: "x" }],
    ["edit", { input: "@@:open /x/agent/managed-skills/a/SKILL.md\n@@:find\na\n" }], ["bash", { command: "echo hi >> ~/x/managed-skills/a/SKILL.md" }], ["eval", { code: "open('/x/memories/mnemopi/a','w')" }]]) {
    assert.match(call(tool, input).block ?? "", /memory tools only/, `${tool} ${JSON.stringify(input)}`);
  }
  assert.ok(!call("write", { path: "notes.txt", content: "about managed-skills" }).block, "the words in a file of the person's are theirs");
});
