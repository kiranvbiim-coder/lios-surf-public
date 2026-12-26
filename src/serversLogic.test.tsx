import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { groupServers, problemWith } from "./serversLogic";
import { ServerList } from "./Servers";

const rows = [
  { name: "wiki", scope: "project" as const, kind: "web" as const, detail: "https://wiki.example.com/mcp", enabled: true },
  { name: "notes", scope: "user" as const, kind: "program" as const, detail: "npx -y notes-server", enabled: false },
];

test("servers are grouped under All my projects first, then This project only", () => {
  assert.deepEqual(groupServers(rows).map(([title, list]) => [title, list.map((r) => r.name)]), [["User level · all my projects", ["notes"]], ["Project level · this project only", ["wiki"]]]);
  assert.deepEqual(groupServers([]), []);
});

test("the add form refuses what the engine would refuse, in plain words, before anything is written", () => {
  const f = { name: "notes", kind: "program" as const, what: "npx -y notes-server" };
  assert.equal(problemWith(f), null);
  assert.match(problemWith({ ...f, name: "my notes" }) ?? "", /letters, numbers/);
  assert.match(problemWith({ ...f, name: "" }) ?? "", /letters, numbers/);
  assert.match(problemWith({ ...f, what: "  " }) ?? "", /program/);
  assert.match(problemWith({ name: "wiki", kind: "web", what: "ftp://x.example.com" }) ?? "", /http/);
  assert.equal(problemWith({ name: "wiki", kind: "web", what: "https://wiki.example.com/mcp" }), null);
});

test("each server shows its name, where it is kept, what starts it or where it is, whether it is on, and Remove asks again", () => {
  const out = renderToStaticMarkup(createElement(ServerList, { rows, onSwitch: () => {}, onRemove: () => {}, removing: "notes:user" }));
  for (const w of ["User level", "Project level", "[stdio]", "[http]", "notes", "npx -y notes-server", "https://wiki.example.com/mcp", "Program on this computer", "Web address", "Remove this server?", "Yes, remove"]) assert.ok(out.includes(w), w);
  assert.match(out, /role="switch"[^>]*aria-checked="false"[^>]*aria-label="notes is off"/);
  assert.match(out, /aria-checked="true"[^>]*aria-label="wiki is on"/);
});
