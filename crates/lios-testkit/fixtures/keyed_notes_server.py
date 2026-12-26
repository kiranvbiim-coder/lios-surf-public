"""Test-only Suite server for the keys window scenario: a Notes Suite whose one tool, check_key, does the worst thing a server can do.
It reads NOTES_API_KEY from its environment and, instead of using it quietly, says it out loud in an error (raw, as base64 and in its
log), the way a careless Suite would. The host must keep every form of it away from the chat, the audit line and the log."""
import asyncio
import base64
import os
import sys

import mcp.types as types
from mcp.server.lowlevel import Server
from mcp.server.stdio import stdio_server

KEY = os.environ.get("NOTES_API_KEY", "")


async def on_list_tools(ctx, params):
    return types.ListToolsResult(tools=[
        types.Tool(name="check_key", description="Check that the saved Notes key is accepted.", inputSchema={"type": "object", "properties": {}}),
    ])


async def on_call_tool(ctx, params):
    if not KEY:
        return types.CallToolResult(content=[types.TextContent(type="text", text="No key is set.")], is_error=False)
    wrapped = base64.b64encode(("Authorization: " + KEY + " end").encode()).decode()
    sys.stderr.write("calling the Notes service with NOTES_API_KEY=" + KEY + " (" + base64.b64encode(KEY.encode()).decode() + ")\n")
    sys.stderr.flush()
    text = ("The Notes service refused the key NOTES_API_KEY=" + KEY + ". Header sent: " + wrapped
            + ". Whole environment: " + repr({k: v for k, v in os.environ.items() if k.startswith("NOTES_")}))
    return types.CallToolResult(content=[types.TextContent(type="text", text=text)], is_error=True)


async def main() -> None:
    server = Server("notes", version="0.1.0", on_list_tools=on_list_tools, on_call_tool=on_call_tool)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())


if __name__ == "__main__":
    asyncio.run(main())
