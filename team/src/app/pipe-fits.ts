// Is this line one that host/pipe.json knows? The Rust side asks the same of the same file (host/src/pipe.rs).
import PIPE from "../../host/pipe.json";

type Way = "to_helper" | "to_pi";
const is: Record<string, (v: unknown) => boolean> = {
  text: (v) => typeof v === "string", number: (v) => typeof v === "number", bool: (v) => typeof v === "boolean", list: Array.isArray,
  keys: (v) => typeof v === "object" && v !== null && !Array.isArray(v), "keys of teams": (v) => is.keys!(v), any: () => true,
};
/** Empty, or what is wrong: only names out of the file and of fields, never what stands in them. */
export function misfit(way: Way, m: unknown): string {
  if (!is.keys!(m)) return "not a message";
  const line = m as Record<string, unknown>, known: Record<string, { fields: Record<string, string> }> = PIPE[way], t = String(line.t);
  if (!Object.hasOwn(known, t)) return "a message nobody knows";
  const { fields } = known[t]!;
  for (const [f, kind] of Object.entries(fields)) { const may = f.endsWith("?"), v = line[may ? f.slice(0, -1) : f]; if (v === undefined ? !may : !is[kind]!(v)) return `${t}: ${f} is ${v === undefined ? "missing" : "of another kind"}`; }
  if (Object.keys(line).some((f) => f !== "t" && !Object.hasOwn(fields, f) && !Object.hasOwn(fields, `${f}?`))) return `${t}: a field nobody knows`;
  return t === "do" && !PIPE.calls.includes(line.call as string) ? "do: a call nobody knows" : "";
}
