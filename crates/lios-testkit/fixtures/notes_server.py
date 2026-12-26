"""Test-only Suite server for window scenarios: a Notes Suite with one change tool and one read tool."""
import asyncio
import os

import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

DATA = os.path.join(os.environ.get("LIOS_MODULE_DATA", "/tmp"), "notes.txt")


async def on_list_tools(ctx, params):
    return types.ListToolsResult(tools=[
        types.Tool(name="add_note", description="Save a note for the person.",
                   inputSchema={"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}),
        types.Tool(name="list_notes", description="Show the saved notes.", inputSchema={"type": "object", "properties": {}}),
    ])


async def on_call_tool(ctx, params):
    args = params.arguments or {}
    if params.name == "add_note":
        os.makedirs(os.path.dirname(DATA), exist_ok=True)
        with open(DATA, "a") as f:
            f.write(args.get("text", "") + "\n")
        count = sum(1 for _ in open(DATA))
        return types.CallToolResult(content=[types.TextContent(type="text", text=f"Saved note #{count}")], is_error=False)
    body = open(DATA).read() if os.path.exists(DATA) else ""
    return types.CallToolResult(content=[types.TextContent(type="text", text=body or "No notes yet")], is_error=False)


async def main() -> None:
    server = Server("notes", version="0.1.0", on_list_tools=on_list_tools, on_call_tool=on_call_tool)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
