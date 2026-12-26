import type { Dialog } from "../ipc";
import { brand } from "../brand";
import { plainTool, suiteOf, type ModuleName } from "../steps";
import "./askedBy.css";

/** Only where the host itself asks. */
export const LIOS_ASKS = "LiOS-Surf asks";

/** Who is asking, from what the host really says and nothing else. `kind` is set by the host alone. A tool of a Suite or of the person's own server is named by that Suite or server;
 *  a tool of the AI is the AI's. What an extension or the AI's own question tool puts into a title proves nothing, so those say only that it is not LiOS-Surf. */
export function askedBy(d: Dialog, modules: ModuleName[] = []): string {
  if ((d as { kind?: string }).kind) return LIOS_ASKS;
  if (d.type === "approval") {
    const suite = suiteOf(d.tool, modules);
    if (suite) return `${modules.find((m) => m.id === suite)?.name ?? suite} asks`;
    return d.tool.startsWith("mcp__") ? `${plainTool(d.tool).split(":")[0]} asks` : "The AI asks";
  }
  return d.type === "ask" ? "The AI asks" : "The AI or an extension asks, not LiOS-Surf";
}
export const AskedBy = ({ d, modules }: { d: Dialog; modules?: ModuleName[] }) => <p className="asked-by" data-added="" data-testid="asked-by">{brand(askedBy(d, modules))}</p>;
