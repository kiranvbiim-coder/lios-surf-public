#!/usr/bin/env node
// Makes what an update needs from a built app: the packed app, its signature and the signed list `latest.json`. Nothing is uploaded.
// The key is taken only from the environment (TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD) by Tauri's own signer: never an argument,
// never written, never printed.
//   node scripts/release/update-list.mjs --app <LiOS-Surf.app> --base <https://where/the/files/lie> --out <folder> [--notes "..."] [--platform darwin-aarch64]
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const value = (name, without) => {
  const at = args.indexOf(`--${name}`);
  if (at >= 0 && args[at + 1]) return args[at + 1];
  if (without !== undefined) return without;
  throw new Error(`--${name} is missing`);
};
if (!process.env.TAURI_SIGNING_PRIVATE_KEY) throw new Error("TAURI_SIGNING_PRIVATE_KEY is not set: the list is signed with the publisher's key, from the environment only");
const app = resolve(value("app")), out = resolve(value("out")), base = value("base").replace(/\/+$/, "");
const plist = readFileSync(join(app, "Contents", "Info.plist"), "utf8");
const version = /<key>CFBundleShortVersionString<\/key>\s*<string>([0-9]+\.[0-9]+\.[0-9]+)<\/string>/.exec(plist)?.[1];
if (!version) throw new Error("the app's Info.plist holds no version like 0.1.2500");
mkdirSync(out, { recursive: true });
const name = `LiOS-Surf-${version}.app.tar.gz`, packed = join(out, name);
// Without the Mac's extra "._" files, which the updater would unpack into the app and break its seal.
const tar = spawnSync("tar", ["-czf", packed, "-C", dirname(app), basename(app)], { stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } });
if (tar.status !== 0) throw new Error("the app could not be packed");
const signed = spawnSync("corepack", ["pnpm@10", "tauri", "signer", "sign", packed], { cwd: root, encoding: "utf8", env: { ...process.env, COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" }, shell: process.platform === "win32" });
// Its own words are not passed on: nothing that came near the key is printed.
if (signed.status !== 0) throw new Error("the signer refused (is the key or its password right?)");
const signature = readFileSync(`${packed}.sig`, "utf8").trim();
const list = { version, notes: value("notes", ""), pub_date: new Date().toISOString(), platforms: { [value("platform", "darwin-aarch64")]: { url: `${base}/${name}`, signature } } };
writeFileSync(join(out, "latest.json"), `${JSON.stringify(list, null, 2)}\n`);
console.log(`made in ${out}: ${name}, ${name}.sig, latest.json (version ${version}). Upload the app first and latest.json last.`);
