// How LiOS-Surf starts the helper. The one place for it: whoever starts it otherwise (LiOS-Surf's Rust side) copies exactly this.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export interface HelperFiles { /** LiOS-Surf's engine, which is a Bun when BUN_BE_BUN=1 */ engine: string; /** helper.js; worker.js lies beside it (tools/pack.ts) */ helper: string; /** lios-link */ link: string }
/** The helper is not started from its file. On a Mac a program of the same person that holds the file mapped for writing can change it and change it back, and neither the sum before nor the time of the last change after tells: the Bun would have read another one. So LiOS-Surf reads it once, checks what it read, and gives just that to the Bun: `first` goes into stdin before any line. This little program takes exactly as much from there and runs it from memory. */
export const loader = (bytes: number, args: string[]): string => `process.argv=[process.argv[0],"helper.js",...${JSON.stringify(args)}];const{readSync:r}=require("node:fs"),b=new Uint8Array(${bytes});for(let n=0,g;n<b.length;n+=g)if(!(g=r(0,b,n,b.length-n)))process.exit(71);await import(URL.createObjectURL(new Blob([b],{type:"text/javascript"})))`;
/** `env` is everything the helper gets of the environment; it takes BUN_BE_BUN out of its own before it starts lios-link. A Bun reads `bunfig.toml`, `.env`, `tsconfig.json` and `package.json` where it is started, and they can put other code before ours: so `cwd` is where only the system may write, and Bun is told to read no such file. */
export function helperCommand(f: HelperFiles, tests: string[] = []): { cmd: string[]; cwd: string; env: Record<string, string>; first: Uint8Array } {
  const env: Record<string, string> = { BUN_BE_BUN: "1", ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) }; // Windows needs it for its network
  const first = new Uint8Array(readFileSync(f.helper)), worker = join(dirname(resolve(f.helper)), "worker.js"), args = [`--link=${resolve(f.link)}`, ...(existsSync(worker) ? [`--worker=${worker}`] : []), ...tests];
  return { cmd: [f.engine, "--no-env-file", `--config=${process.platform === "win32" ? "NUL" : "/dev/null"}`, "-e", loader(first.length, args)], cwd: process.env.SystemRoot ?? "/", env, first };
}
