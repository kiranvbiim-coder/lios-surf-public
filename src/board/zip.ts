// An Excel or OpenDocument file is a zip, and a few megabytes of zip can unpack to gigabytes. Before the sheet library opens one, what it unpacks to is added up
// from the zip's own list, and each entry's header is made to say the same, so that the library never takes more room than that.
export const MOST_UNPACKED = 300 * 1024 * 1024;
export class Unpacks extends Error {}
const TOO_MUCH = "The file unpacks to too much (more than 300 MB).";
const BROKEN = "The file could not be read. It has to be an Excel, OpenDocument or CSV file.";

/** A copy of the zip that is safe to open. The places read here are those the library reads (end of the list from the back, then each entry's header). */
export function bounded(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice(), view = new DataView(out.buffer);
  const u16 = (at: number) => view.getUint16(at, true), u32 = (at: number) => view.getUint32(at, true);
  let end = out.length - 22;
  while (end >= 0 && u32(end) !== 0x06054b50) end--;
  if (end < 0) throw new Unpacks(BROKEN);
  // A zip64 field would give other sizes than the ones checked here: it is renamed, so that it is not read.
  const hide = (from: number, length: number) => { for (let x = from; x + 4 <= Math.min(out.length, from + length); x += 4 + u16(x + 2)) if (u16(x) === 1) view.setUint16(x, 0xcafe, true); };
  let at = u32(end + 16), total = 0;
  for (let n = u16(end + 8); n > 0; n--) {
    if (at + 46 > out.length || u32(at) !== 0x02014b50) throw new Unpacks(BROKEN);
    const method = u16(at + 10), packed = u32(at + 20), name = u16(at + 28), extra = u16(at + 30), local = u32(at + 42);
    let size = u32(at + 24);
    // A packed entry that says it is empty would be unpacked without any bound.
    if (size === 0 && method !== 0) view.setUint32(at + 24, (size = 1), true);
    total += size;
    if (total > MOST_UNPACKED || size === 0xffffffff || packed === 0xffffffff) throw new Unpacks(TOO_MUCH);
    // A zip inside the zip (Apple Numbers) would be opened by the library without any of this.
    if (/(^|\/)Index\.zip$|\.iwa$/i.test(new TextDecoder().decode(out.subarray(at + 46, at + 46 + name)))) throw new Unpacks(BROKEN);
    hide(at + 46 + name, extra);
    if (local + 30 > out.length || u32(local) !== 0x04034b50) throw new Unpacks(BROKEN);
    view.setUint32(local + 18, packed, true);
    view.setUint32(local + 22, size, true);
    hide(local + 30 + u16(local + 26), u16(local + 28));
    at += 46 + name + extra + u16(at + 32);
  }
  return out;
}
