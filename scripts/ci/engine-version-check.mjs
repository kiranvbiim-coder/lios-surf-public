// Weekly engine-version check. Reads the pinned engine from engineering/engine.lock.json, asks the public GitHub
// releases feed (no token) what is newer, and prints a short report. It never changes the pin.
// Run: node scripts/ci/engine-version-check.mjs [--json]     Exit: 0 always (even when behind), 2 on network failure.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const KEYWORDS = ["rpc", "wire", "protocol", "ui", "settings"];
export const REPLAY_COMMAND =
  "npm run test:ui && cargo test -p lios-testkit --test replay_logs --test engine_parity";

const parseVersion = (tag) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(String(tag ?? "").trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};
export const compareTags = (a, b) => {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
};

/** "owner/name" from a repository URL such as https://github.com/can1357/oh-my-pi. */
export function repoSlug(url) {
  const m = /github\.com[/:]([^/]+)\/([^/.\s]+?)(?:\.git)?\/?$/.exec(String(url ?? ""));
  if (!m) throw new Error(`cannot read a GitHub repository from "${url}"`);
  return `${m[1]}/${m[2]}`;
}

/** Lines of release notes that mention a wire/rpc-style keyword (whole words, case-insensitive). */
export function keywordLines(body) {
  const re = new RegExp(`\\b(${KEYWORDS.join("|")})\\b`, "i");
  return String(body ?? "")
    .split(/\r?\n/)
    .map((l) => l.replace(/^[\s>*\-#]+/, "").trim())
    .filter((l) => l && re.test(l));
}

/**
 * Pure parser. `releases` is the raw GitHub releases array; `pinTag` the pinned tag.
 * Drafts and prereleases are ignored. Returns the report object.
 */
export function analyse(releases, pinTag) {
  if (!Array.isArray(releases)) throw new Error("release feed is not a list");
  const stable = releases
    .filter((r) => r && !r.draft && !r.prerelease && parseVersion(r.tag_name))
    .sort((a, b) => compareTags(b.tag_name, a.tag_name));
  const latest = stable[0]?.tag_name ?? null;
  const newer = stable.filter((r) => compareTags(r.tag_name, pinTag) > 0);
  const pinInFeed = stable.some((r) => r.tag_name === pinTag);
  const changes = newer
    .map((r) => ({ tag: r.tag_name, url: r.html_url ?? null, lines: keywordLines(r.body) }))
    .filter((c) => c.lines.length);
  return {
    pinned: pinTag,
    latest,
    behind: newer.length,
    upToDate: newer.length === 0,
    // The feed page may not reach back to the pin; then "behind" is a lower bound.
    behindIsLowerBound: newer.length > 0 && !pinInFeed,
    newerTags: newer.map((r) => r.tag_name).reverse(),
    wireChanges: changes,
    replayCommand: REPLAY_COMMAND,
  };
}

export function render(rep) {
  const out = [];
  out.push(`Engine pinned : ${rep.pinned}`);
  out.push(`Engine latest : ${rep.latest ?? "unknown"}`);
  if (rep.upToDate) out.push("Status        : up to date. Nothing to do.");
  else out.push(`Status        : ${rep.behindIsLowerBound ? "at least " : ""}${rep.behind} release(s) behind (${rep.newerTags.join(", ")})`);
  if (!rep.upToDate) {
    if (rep.wireChanges.length) {
      out.push("Notes that mention rpc / wire / protocol / ui / settings:");
      for (const c of rep.wireChanges) {
        out.push(`  ${c.tag}${c.url ? ` (${c.url})` : ""}`);
        for (const l of c.lines.slice(0, 8)) out.push(`    - ${l.length > 160 ? l.slice(0, 157) + "..." : l}`);
        if (c.lines.length > 8) out.push(`    ... and ${c.lines.length - 8} more line(s)`);
      }
    } else out.push("Notes mention no rpc / wire / protocol / ui / settings changes (still read them).");
    out.push("After a bump (in a worktree, never on main), re-run parity:");
    out.push(`  ${rep.replayCommand}`);
    out.push("Procedure: docs/ENGINE-UPDATE.md. This script never changes the pin.");
  }
  return out.join("\n");
}

export function readPin(root) {
  const lock = JSON.parse(readFileSync(join(root, "engineering", "engine.lock.json"), "utf8"));
  return { tag: lock.engine.tag, repository: lock.engine.repository };
}

async function main() {
  const json = process.argv.includes("--json");
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const pin = readPin(root);
  const url = `https://api.github.com/repos/${repoSlug(pin.repository)}/releases?per_page=100`;
  let releases;
  try {
    const res = await fetch(url, {
      headers: { accept: "application/vnd.github+json", "user-agent": "lios-pi-engine-version-check" },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error(`release feed answered HTTP ${res.status}`);
    releases = await res.json();
  } catch (e) {
    const msg = `Could not reach the release feed: ${e?.message ?? e}`;
    console.error(json ? JSON.stringify({ error: msg, pinned: pin.tag }) : msg);
    process.exit(2);
  }
  const rep = analyse(releases, pin.tag);
  console.log(json ? JSON.stringify(rep, null, 2) : render(rep));
  process.exit(0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
