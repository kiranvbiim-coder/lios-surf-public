/** A first page of text as a picture: the real words of the file on paper, as large as they are on a page. For files that have no drawn page of their own. */
export function textPage(title: string, text: string, width: number): HTMLCanvasElement {
  const c = document.createElement("canvas"), g = c.getContext("2d")!, k = width / 595; c.width = width; c.height = Math.round(width * Math.SQRT2);
  const look = getComputedStyle(document.documentElement), ink = (name: string, or: string) => look.getPropertyValue(name).trim() || or, face = ink("--font-ui", "sans-serif"), wide = 595 - 108; let y = 78;
  g.scale(k, k); g.fillStyle = ink("--paper", "white"); g.fillRect(0, 0, 595, 842);
  const lines = (words: string, size: number, weight: number, high: number, colour: string, most = 99) => {
    g.font = `${weight} ${size}px ${face}`; g.fillStyle = colour; let line = "", n = 0;
    for (const w of [...words.split(/\s+/), null]) { if (w !== null && g.measureText(line + w).width <= wide) { line += `${w} `; continue; } if (y > 790 || n++ >= most) return; g.fillText(line.trimEnd(), 54, y); y += high; line = w === null ? "" : `${w} `; }
  };
  lines(title, 30, 520, 34, ink("--on-paper", "black"), 3); y += 14;
  for (const part of text.split(/\n+/)) { if (y > 790) break; const head = /^#{1,6}\s+(.*)/.exec(part); if (head?.[1] === title) continue; if (head) { y += 8; lines(head[1], 17, 560, 23, ink("--on-paper", "black")); } else lines(part.replace(/[*_`#>|]/g, ""), 12.5, 420, 19, ink("--on-paper-2", "black")); y += 7; }
  return c;
}
