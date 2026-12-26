// A stand-in for the search service Tavily, for tests only: the REAL engine asks it, being started with HTTPS_PROXY pointing here and NODE_EXTRA_CA_CERTS trusting the
// throwaway authority made here (as fake-oauth.mjs). Nothing outside this computer is contacted; every other address is refused.
//
//   node scripts/window/fake-search.mjs <folder>     prints "READY <port>"; writes ca.pem and asked.log into <folder>, one line per search: the authorization and the words.
//   A search with "refused" in its words is answered with an error, so that the next service is asked.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import path from "node:path";

const HOST = "api.tavily.com", dir = path.resolve(process.argv[2]);
fs.mkdirSync(dir, { recursive: true });
const ssl = (...args) => execFileSync("openssl", args, { cwd: dir, stdio: "ignore" }), file = (name) => path.join(dir, name);
ssl("req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=LiOS test authority");
ssl("req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", `/CN=${HOST}`);
fs.writeFileSync(file("ext.cnf"), `subjectAltName=DNS:${HOST}\n`);
ssl("x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "2", "-extfile", "ext.cnf");
fs.writeFileSync(file("asked.log"), "");

const service = https.createServer({ key: fs.readFileSync(file("leaf.key")), cert: fs.readFileSync(file("leaf.pem")) }, async (req, res) => {
  let body = ""; for await (const piece of req) body += piece;
  const query = String(JSON.parse(body || "{}").query ?? "");
  fs.appendFileSync(file("asked.log"), `${req.headers.authorization} | ${query}\n`);
  res.writeHead(query.includes("refused") ? 500 : 200, { "content-type": "application/json" });
  res.end(JSON.stringify(query.includes("refused") ? { detail: "refused" } : { answer: "Found by Tavily.", results: [{ title: "From Tavily", url: "https://example.com/tavily", content: "What Tavily found." }] }));
});
service.listen(0, "127.0.0.1", () => {
  const proxy = http.createServer((_, res) => { res.statusCode = 502; res.end(); });
  proxy.on("connect", (req, sock, head) => {
    sock.on("error", () => sock.destroy()); // the engine hangs up on what it no longer wants
    if (req.url !== `${HOST}:443`) return void sock.end("HTTP/1.1 502 Not here\r\n\r\n");
    const up = net.connect(service.address().port, "127.0.0.1", () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on("error", () => sock.destroy()); sock.on("close", () => up.destroy());
  });
  proxy.listen(0, "127.0.0.1", () => console.log(`READY ${proxy.address().port}`));
});
