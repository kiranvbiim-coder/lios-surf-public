#!/usr/bin/env node
// Adds --remap-path-prefix for this machine's checkout, cargo and rustup folders to RUSTFLAGS for the later steps of a CI job,
// the same rule as scripts/tauri-build.mjs: no build-machine paths inside what we ship (the exposure gate scans for them).
import { appendFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const home = process.env.HOME || process.env.USERPROFILE || "";
const cargoHome = process.env.CARGO_HOME || `${home}/.cargo`;
const rustupHome = process.env.RUSTUP_HOME || `${home}/.rustup`;
const pairs = [[root, "lios-pi"], [cargoHome, "cargo"], [rustupHome, "rustup"]].filter(([from]) => from && from !== "/");
const flags = `${process.env.RUSTFLAGS ?? ""} ${pairs.map(([from, to]) => `--remap-path-prefix=${from}=${to}`).join(" ")}`.trim();
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `RUSTFLAGS=${flags}\n`);
console.log(`RUSTFLAGS=${flags}`);
