#!/usr/bin/env python3
"""Smallest useful module server: speaks MCP over stdin/stdout with no dependencies.
Replace `TOOLS` and `call`. Rules: at most 12 tools, each with a plain description and a typed input schema;
return exact numbers from code, never from the model; write only into LIOS_MODULE_DATA; log to stderr.
Every tool must also be declared in module.json (`tools`): reads say access read, changes say how to undo them."""
import json
import os
import sys

READ = {"readOnlyHint": True, "destructiveHint": False, "idempotentHint": True, "openWorldHint": False}
CHANGE = {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": False, "openWorldHint": False}

TOOLS = [
    {
        "name": "add",
        "description": "Add two numbers exactly. Use for any arithmetic the person needs a precise answer to.",
        "inputSchema": {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}, "required": ["a", "b"]},
        "annotations": READ,
    },
    {
        "name": "find_notes",
        "description": "List the saved notes, optionally only those whose title or text contains a word.",
        "inputSchema": {"type": "object", "properties": {"contains": {"type": "string"}}},
        "annotations": READ,
    },
    {
        "name": "add_note",
        "description": "Save a note with a title and text. Returns the new note's id.",
        "inputSchema": {"type": "object", "properties": {"title": {"type": "string"}, "text": {"type": "string"}}, "required": ["title"]},
        "annotations": CHANGE,
    },
    {
        "name": "remove_note",
        "description": "Remove one saved note by its id.",
        "inputSchema": {"type": "object", "properties": {"id": {"type": "string"}}, "required": ["id"]},
        "annotations": {**CHANGE, "destructiveHint": True},
    },
]


def store():
    return os.path.join(os.environ.get("LIOS_MODULE_DATA", "."), "notes.json")


def load():
    try:
        with open(store()) as f:
            return json.load(f)
    except FileNotFoundError:
        return []


def save(notes):
    with open(store(), "w") as f:
        json.dump(notes, f)


def call(name, args):
    if name == "add":
        return {"sum": args["a"] + args["b"]}
    if name == "find_notes":
        word = str(args.get("contains", "")).lower()
        return {"notes": [n for n in load() if word in (n["title"] + " " + n["text"]).lower()]}
    if name == "add_note":
        notes = load()
        note = {"id": str(1 + max([int(n["id"]) for n in notes] or [0])), "title": args["title"], "text": args.get("text", "")}
        save(notes + [note])
        return note
    if name == "remove_note":
        notes = load()
        if not any(n["id"] == args["id"] for n in notes):
            raise ValueError(f"there is no note with id {args['id']}")
        save([n for n in notes if n["id"] != args["id"]])
        return {"removed": args["id"]}
    raise ValueError(f"unknown tool {name}")


def reply(i, result=None, error=None):
    msg = {"jsonrpc": "2.0", "id": i}
    msg.update({"error": error} if error else {"result": result})
    print(json.dumps(msg), flush=True)


for raw in sys.stdin:
    if not raw.strip():
        continue
    m = json.loads(raw)
    method, i = m.get("method"), m.get("id")
    if method == "initialize":
        reply(i, {"protocolVersion": m["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "example", "version": "0.1.0"}})
    elif method == "tools/list":
        reply(i, {"tools": TOOLS})
    elif method == "tools/call":
        try:
            out = call(m["params"]["name"], m["params"].get("arguments", {}))
            reply(i, {"content": [{"type": "text", "text": json.dumps(out)}]})
        except Exception as e:  # a precise error, not a crash
            reply(i, {"content": [{"type": "text", "text": str(e)}], "isError": True})
    elif i is not None:
        reply(i, error={"code": -32601, "message": "method not found"})
