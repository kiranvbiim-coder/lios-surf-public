import { invoke } from "./host";
import type { ServerScope } from "./serversLogic";

/** One key of one server: whether it is saved. The host has no way to return the value. */
export interface McpKey { id: string; set: boolean }
export interface McpStatus { name: string; state: "off" | "needs-keys" | "ok" | "broken" | "web"; tools: string[]; problem: string | null; missingKeys: string[] }

export const mcpStatus = (projectId: string, scope: ServerScope, name: string) => invoke<McpStatus>("mcp_status", { projectId, scope, name });
export const mcpAddProgram = (projectId: string, scope: ServerScope, name: string, commandLine: string, env: Record<string, string>, keys: string[]) => invoke<void>("mcp_add_program", { projectId, scope, name, commandLine, env, keys });
export const mcpKeys = (projectId: string, scope: ServerScope, name: string) => invoke<McpKey[]>("mcp_keys", { projectId, scope, name });
export const mcpKeySet = (projectId: string, scope: ServerScope, name: string, key: string, value: string) => invoke<McpKey[]>("mcp_key_set", { projectId, scope, name, key, value });
export const mcpKeyClear = (projectId: string, scope: ServerScope, name: string, key: string) => invoke<McpKey[]>("mcp_key_clear", { projectId, scope, name, key });
