// Builds the team's page. A browser has no node:crypto and no Buffer; ui/doc/demo/crypto.ts has the little of them that an open document needs.
import { join } from "node:path";
export const buildPage = (outdir: string) => Bun.build({ entrypoints: [join(import.meta.dir, "index.html")], outdir, minify: true, target: "browser", define: { "process.env.NODE_ENV": '"production"' }, plugins: [{ name: "sha256", setup(b) { b.onResolve({ filter: /^node:crypto$/ }, () => ({ path: join(import.meta.dir, "../doc/demo/crypto.ts") })); } }] });
