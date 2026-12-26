import { invoke as tauriInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { devView } from "./devView";
import { brandError } from "./engineText";
import { problemText } from "./problemText";

/** Every call into the host. A refusal comes back as text: it passes the brand filter once and loses any raw engine-decode detail here (kept in Developer mode). */
export const invoke = <T>(command: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> => tauriInvoke<T>(command, args, options).catch((e: unknown) => { const t = brandError(e); throw typeof t === "string" ? problemText(t, devView()) : t; });
