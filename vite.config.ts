import { realpathSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

/** The window needs only which slash commands are terminal-only, not the internal notes about where each one lives. */
const coverageStatusOnly = {
  name: "coverage-status-only",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.split("?")[0].endsWith("engineering/coverage.json")) return null;
    const all = JSON.parse(code).terminalOnlySlash as Record<string, { status: string }>;
    const slim = Object.fromEntries(Object.entries(all).map(([k, v]) => [k, { status: v.status }]));
    return { code: JSON.stringify({ terminalOnlySlash: slim }), map: null };
  },
};

/** The package names the vendored tool views import, as their folders in src/vendor (the same map is in tsconfig.json). */
const vendored = (path: string) => fileURLToPath(new URL(`./src/vendor/omp-tool-view/${path}`, import.meta.url));

/** The team's screens (team/ui) bring a copy of an older kit with the same class names as ours. In LiOS Pi our kit draws them; loaded here, theirs would change every button of
 *  the app from the moment a team is opened. Its tokens are given in src/teampart/teampart.css. An open document asks Node for SHA-256 and Buffer; a window has the few lines of them
 *  that the team's own page uses. */
const ourKitForTheTeam = {
  name: "our-kit-for-the-team",
  enforce: "pre" as const,
  resolveId: (source: string, from?: string) => (source === "node:crypto" && from?.replaceAll("\\", "/").includes("/team/") ? fileURLToPath(new URL("./team/ui/doc/demo/crypto.ts", import.meta.url)) : from?.replaceAll("\\", "/").includes("/team/ui/") && /\/(kit|tokens)\.css$/.test(source) ? "\0team-kit.css" : null),
  load: (id: string) => (id === "\0team-kit.css" ? "" : null),
};

export default defineConfig({
  resolve: { alias: { "@oh-my-pi/pi-wire": vendored("wire/src/index.ts"), "@oh-my-pi/pi-utils": vendored("utils/src"), "@oh-my-pi/omp-stats": vendored("stats/src") } },
  plugins: [coverageStatusOnly, ourKitForTheTeam, react()],
  clearScreen: false,
  // Only our own page: the team's demo pages (team/ui) need packages that are not here, and the search for them stops with an error.
  optimizeDeps: { entries: ["index.html"] },
  // The full terminal view is a support build only; the shipping bundle drops it (and its library) entirely.
  define: { __SUPPORT_TERMINAL__: JSON.stringify(process.env.LIOS_SUPPORT_TERMINAL === "1") },
  // The letters lie in node_modules, which may be a link to another tree: its true place is served too (development only).
  server: { port: 1420, strictPort: true, host: "127.0.0.1", fs: { allow: [".", realpathSync("node_modules")] } },
  // A font is always a file of its own: the app's content policy (default-src 'self') refuses one written into the css as data:.
  build: { target: "es2022", outDir: "dist", assetsInlineLimit: (file: string) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined) },
});
