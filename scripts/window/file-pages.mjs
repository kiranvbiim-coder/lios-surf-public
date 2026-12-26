// Files as their first pages: a text as the window draws it, a PDF as the computer draws it, a file nobody can show with its name; an opened PDF shows its page; Library's packs have covers.
// Run by run-checks.mjs (`filepages`).
import { open, wait } from "./webview.mjs";

/** On each sheet: its name, how much of it is ink, how much of it is red. */
const SHEETS = `JSON.stringify([...document.querySelectorAll(".sheets-grid li")].map((li) => { const c = li.querySelector("canvas"), said = li.querySelector("b").textContent; if (!c || !c.width) return [said, 0, 0];
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let ink = 0, red = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3] > 200 && d[i] + d[i + 1] + d[i + 2] < 330) ink++; if (d[i] > 180 && d[i + 1] < 80 && d[i + 3] > 200) red++; }
  return [said, ink, red]; }))`;

export async function filePages(browser, { port, width, height, shots }) {
  const page = await open(port, { width, height }), wrong = [], check = (ok, what) => { if (!ok) wrong.push(what); };
  const shot = async (name) => { if (shots) await page.screenshot(`${shots}/${name}-${width}.png`); };
  try {
    await page.until("New chat", () => page.evaluate("document.body.innerText.includes('New chat')"), 15000);
    await page.evaluate(`{ const h = window.__mock.handlers, c = Object.assign(document.createElement("canvas"), { width: 300, height: 400 }), g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 300, 400); g.fillStyle = "#d01010"; g.fillRect(40, 40, 220, 120);
      const base64 = c.toDataURL("image/png").split(",")[1]; window.__drawn = [];
      h.list_files = () => ["notes.md", "report.pdf", "old.bin"].map((name) => ({ name, isDir: false, size: 9, modified: 1 }));
      h.preview_file = (a) => a.path === "notes.md" ? { kind: "text", text: "# Quarterly notes\\n\\nThe turnover rose in every month.", truncated: false } : { kind: "unsupported", reason: "This file has no preview.", size: 9 };
      h.first_page = (a) => { window.__drawn.push(a.path); return a.path === "report.pdf" ? { kind: "image", mime: "image/png", base64 } : null; }; } 1`);
    await page.mouse("[data-testid=files-button]"); await wait(700); await page.mouse("text/Pages"); await wait(900);
    // A sheet is drawn when it comes near the eye and let go when it leaves it: each is read while it is seen.
    const got = [];
    for (let i = 0; i < 3; i++) { await page.evaluate(`document.querySelectorAll(".sheets-grid li")[${i}]?.scrollIntoView({ block: "center" }); 1`); await wait(700); const s = JSON.parse(await page.evaluate(SHEETS)); if (s[i]) got.push(s[i]); }
    const of = (name) => got.find(([n]) => n === name) ?? [name, -1, -1];
    await shot("file-pages");
    check(got.length === 3, `${got.length} sheets, not 3`);
    check(of("notes.md")[1] > 50, `the text is not drawn: ${of("notes.md")}`);
    check(of("report.pdf")[2] > 1000, `the first page of the PDF is not on its sheet: ${of("report.pdf")}`);
    check(of("old.bin")[1] > 10 && of("old.bin")[2] === 0, `a file nobody can show has not its name: ${of("old.bin")}`);
    check(!(await page.evaluate("window.__drawn.includes('notes.md')")), "the computer is asked for a text the window reads itself");
    await page.evaluate(`document.querySelectorAll(".sheets-grid li")[1].scrollIntoView({ block: "center" }); 1`); await wait(400);
    await page.mouse("text/report.pdf"); await wait(700);
    check(await page.evaluate(`(() => { const i = document.querySelector(".files .preview img"); return !!i && i.naturalWidth === 300 && i.getBoundingClientRect().height > 40 && document.querySelector(".files .preview").innerText.includes("The first page"); })()`), "an opened PDF does not show its first page");
    await shot("file-pages-open");
  } catch (e) { wrong.push(String(e)); } finally { page.close(); }
  return wrong;
}
