"""Test-only MCP server for the gateway experiments: a tool that logs each call it receives and then holds for N seconds."""
import asyncio
import os
import time

import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

LOG = os.environ["HOLD_LOG"]


def note(line: str) -> None:
    with open(LOG, "a") as f:
        f.write(f"{time.time():.1f} {line}\n")


async def on_list_tools(ctx, params):
    return types.ListToolsResult(tools=[types.Tool(
        name="put", description="Pretend to change something: log the call, wait, answer.",
        inputSchema={"type": "object", "properties": {"seconds": {"type": "number"}, "tag": {"type": "string"}, "bytes": {"type": "number"}}, "required": ["seconds", "tag"]})])


async def on_call_tool(ctx, params):
    args = params.arguments or {}
    note(f"start {args.get('tag')}")
    await asyncio.sleep(float(args.get("seconds", 0)))
    note(f"end {args.get('tag')}")
    return types.CallToolResult(content=[types.TextContent(type="text", text=f"done {args.get('tag')}" + "x" * int(args.get("bytes", 0)))], is_error=False)


async def main() -> None:
    server = Server("hold", version="0.1.0", on_list_tools=on_list_tools, on_call_tool=on_call_tool)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
