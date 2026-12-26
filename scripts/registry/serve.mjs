// A tiny static server WITH Range support for the test registry (python's http.server has none).
// usage: node serve.mjs <folder> [--port N] [--cut-after BYTES]
//   --rate BYTES_PER_SECOND: slows every download so a person (or a scenario) can press Cancel part-way.
//   --log FILE: one line per request ("GET /x.zip bytes=2000000-") so a scenario can prove a resume really sent a Range.
//   --cut-after: the first full (non-Range) download of each file is cut after that many bytes, so resume can be tested.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const dir = path.resolve(args[0] || ".");
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const port = Number(opt("--port", "8765"));
const cutAfter = opt("--cut-after") ? Number(opt("--cut-after")) : null;
const rate = opt("--rate") ? Number(opt("--rate")) : null;
const logFile = opt("--log");
const cutDone = new Set();

http.createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, "http://x").pathname).replace(/^\/+/, "");
  const file = path.resolve(dir, name);
  if (!file.startsWith(dir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end("not found"); }
  if (logFile) fs.appendFileSync(logFile, `${req.method} /${name} ${req.headers.range || ""}\n`);
  const size = fs.statSync(file).size;
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  let start = 0, end = size - 1, status = 200;
  if (range) {
    start = range[1] ? Number(range[1]) : 0; if (range[2]) end = Math.min(Number(range[2]), size - 1);
    if (start >= size) { res.writeHead(416, { "Content-Range": `bytes */${size}` }); return res.end(); }
    status = 206;
  }
  const headers = { "Content-Length": end - start + 1, "Accept-Ranges": "bytes", "Content-Type": name.endsWith(".json") ? "application/json" : "application/octet-stream" };
  if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  res.writeHead(status, headers);
  if (req.method === "HEAD") return res.end();
  let stream = fs.createReadStream(file, { start, end });
  if (cutAfter !== null && !range && !cutDone.has(name) && size > cutAfter) {
    cutDone.add(name);
    let sent = 0;
    stream.on("data", (c) => { if (sent >= cutAfter) return; const part = c.subarray(0, cutAfter - sent); sent += part.length; const last = sent >= cutAfter; res.write(part, last ? () => res.socket.destroy() : undefined); if (last) stream.destroy(); });
    return;
  }
  if (rate) {
    (async () => { for await (const chunk of stream) { if (!res.write(chunk)) await new Promise((r) => res.once("drain", r)); await new Promise((r) => setTimeout(r, (chunk.length / rate) * 1000)); } res.end(); })().catch(() => res.destroy());
    res.on("close", () => stream.destroy());
    return;
  }
  stream.pipe(res);
}).listen(port, "127.0.0.1", () => console.log(`test registry on http://127.0.0.1:${port}/ serving ${dir}${cutAfter ? ` (first download cut after ${cutAfter} bytes)` : ""}`));
