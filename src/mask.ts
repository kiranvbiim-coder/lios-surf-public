/** Keeps the engine's product name off the terminal screen. The word is swapped for same-length text so nothing on screen shifts.
 *  Only the standalone word: paths such as ~/.omp/ and web addresses such as my.omp.sh are left as they are, since they must stay usable. */
const WORD = /[A-Za-z0-9._\/~'"`-]/;
const isWord = (b: number | undefined) => b !== undefined && b < 128 && WORD.test(String.fromCharCode(b));
const afterWord = (b: number | undefined, next: number | undefined) => isWord(b) && b !== 0x2d && !(b === 0x2e && !isWord(next)); // "OMP-native" and a full stop after it are still the name
const lower = (b: number) => b | 0x20;

function swap(out: Uint8Array, at: number) {
  const [o, m, p] = [out[at], out[at + 1], out[at + 2]];
  const upper = o === 0x4f && m === 0x4d && p === 0x50, title = o === 0x4f && m === 0x6d;
  const r = upper ? "LIO" : title ? "Lio" : "lio";
  for (let i = 0; i < 3; i++) out[at + i] = r.charCodeAt(i);
}

/** Replaces standalone "omp" (any case) in `bytes`. `last` says the text ends here, so a trailing match counts. */
export function maskName(bytes: Uint8Array, last: boolean): { out: Uint8Array; held: Uint8Array } {
  const out = bytes.slice();
  for (let i = 0; i + 2 < out.length; i++) {
    if (lower(out[i]) !== 0x6f || lower(out[i + 1]) !== 0x6d || lower(out[i + 2]) !== 0x70) continue;
    if (isWord(out[i - 1]) || afterWord(out[i + 3], out[i + 4])) continue;
    if (i + 3 === out.length && !last) continue; // the next chunk may continue the word
    swap(out, i);
  }
  // Hold back a tail that might still become the word in the next chunk.
  let hold = 0;
  if (!last) for (const n of [3, 2, 1]) {
    const tail = out.subarray(out.length - n);
    if (tail.length === n && [...tail].every((b, k) => lower(b) === [0x6f, 0x6d, 0x70][k]) && !isWord(out[out.length - n - 1])) { hold = n; break; }
  }
  return { out: out.subarray(0, out.length - hold), held: out.slice(out.length - hold) };
}
