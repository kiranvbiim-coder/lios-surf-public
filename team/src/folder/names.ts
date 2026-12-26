// File names and sizes: all that someone with the folder and without a key can read. Only letters, digits, - and _, at most 81 characters:
// allowed on Windows, OneDrive and Dropbox. The folder itself may have a path of up to 170 characters (Windows and Dropbox stop at 260).
import type { DeviceId } from "../contract.ts";

/**
 * `o-<device>-<k>.lts`: one file. `p-<device>-<from>-<to>.lts`: that computer's files from..to in one.
 * `path` is the name it was written under. Sync programs make copies with something added, "(1)", "(Priya's conflicted copy 2026-12-22)" or "-PRIYA-PC":
 * they are the same file, and the content decides whether they are any good.
 */
export interface Name { path: string; device: DeviceId; from: number; to: number; pack: boolean }
const NAME = /^(?:o-([A-Za-z0-9_-]{43})-([1-9]\d{0,14})|p-([A-Za-z0-9_-]{43})-([1-9]\d{0,14})-([1-9]\d{0,14}))(?:[^\d/\\][^/\\]*)?\.lts$/;
export const LONGEST_FOLDER = 170;

export const fileName = (device: DeviceId, k: number): string => `o-${device}-${k}.lts`;
export const packName = (device: DeviceId, from: number, to: number): string => `p-${device}-${from}-${to}.lts`;
export function parseName(found: string): Name | null {
  const m = found.length > 400 ? null : NAME.exec(found);
  if (!m) return null;
  if (m[1]) return { path: fileName(m[1], Number(m[2])), device: m[1], from: Number(m[2]), to: Number(m[2]), pack: false };
  const from = Number(m[4]), to = Number(m[5]);
  return from < to ? { path: packName(m[3]!, from, to), device: m[3]!, from, to, pack: true } : null;
}

/** Rounded up so that the size gives away little: at most about 12 % more (Padmé, Nikitin and others, PETS 2019). */
export function rounded(n: number, least = 0): number {
  if (n <= least || n < 2) return Math.max(n, least);
  const e = Math.floor(Math.log2(n)), s = Math.floor(Math.log2(e)) + 1, step = 2 ** Math.max(0, e - s);
  return Math.ceil(n / step) * step;
}
