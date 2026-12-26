/** The terminal colours an extension's widget lines may carry (SGR escape codes), turned into runs the page can draw. Anything else in an
 *  escape sequence is dropped; the text is never changed. */
export interface Run { text: string; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean; fg?: string; bg?: string }

const PALETTE = ["#3b3b3b", "#c0392b", "#2e8b57", "#b8860b", "#2f6fb5", "#8e44ad", "#1f8a8a", "#bdbdbd", "#6e6e6e", "#e74c3c", "#3cb371", "#d4a017", "#5b9bd5", "#b06fd0", "#2fb5b5", "#ececec"];

function colour(n: number): string { return PALETTE[n] ?? "inherit"; }

function xterm256(n: number): string {
  if (n < 16) return colour(n);
  if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
  const i = n - 16, steps = [0, 95, 135, 175, 215, 255];
  return `rgb(${steps[Math.floor(i / 36)]},${steps[Math.floor(i / 6) % 6]},${steps[i % 6]})`;
}

/** The text without any escape sequence. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g, "");
}

/** One line as runs of text with the style each carries. */
export function parseAnsi(line: string): Run[] {
  const runs: Run[] = [];
  let style: Omit<Run, "text"> = {};
  // eslint-disable-next-line no-control-regex
  const token = /\u001b\[([0-9;]*)m|\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
  let at = 0;
  const push = (text: string) => { if (text) runs.push({ text, ...style }); };
  for (let m = token.exec(line); m; m = token.exec(line)) {
    push(line.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[1] === undefined) continue;
    const codes = m[1] === "" ? [0] : m[1].split(";").map(Number);
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) style = {};
      else if (c === 1) style = { ...style, bold: true };
      else if (c === 2) style = { ...style, dim: true };
      else if (c === 3) style = { ...style, italic: true };
      else if (c === 4) style = { ...style, underline: true };
      else if (c === 22) style = { ...style, bold: false, dim: false };
      else if (c === 23) style = { ...style, italic: false };
      else if (c === 24) style = { ...style, underline: false };
      else if (c >= 30 && c <= 37) style = { ...style, fg: colour(c - 30) };
      else if (c >= 90 && c <= 97) style = { ...style, fg: colour(c - 90 + 8) };
      else if (c >= 40 && c <= 47) style = { ...style, bg: colour(c - 40) };
      else if (c >= 100 && c <= 107) style = { ...style, bg: colour(c - 100 + 8) };
      else if (c === 39) style = { ...style, fg: undefined };
      else if (c === 49) style = { ...style, bg: undefined };
      else if ((c === 38 || c === 48) && codes[i + 1] === 5) { const v = xterm256(codes[i + 2] ?? 0); style = c === 38 ? { ...style, fg: v } : { ...style, bg: v }; i += 2; }
      else if ((c === 38 || c === 48) && codes[i + 1] === 2) { const v = `rgb(${codes[i + 2] ?? 0},${codes[i + 3] ?? 0},${codes[i + 4] ?? 0})`; style = c === 38 ? { ...style, fg: v } : { ...style, bg: v }; i += 4; }
    }
  }
  push(line.slice(at));
  return runs;
}
