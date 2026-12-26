import type { ToolPayload } from "./steps";

/** For tests: a step's payload from its arguments, the text it came back with and its diff. */
export const viewOf = (args?: unknown, text?: string, diff?: string, isError = false): ToolPayload => ({
  ...(args === undefined ? {} : { args }), ...(text === undefined ? {} : { result: { content: [{ type: "text", text }], details: diff === undefined ? undefined : { diff }, isError } }),
});
