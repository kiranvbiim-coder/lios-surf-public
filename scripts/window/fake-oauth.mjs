// A stand-in for the ChatGPT sign-in service, for window scenarios only. The REAL engine runs its REAL sign-in against it:
// the app is started with HTTPS_PROXY pointing at this program and NODE_EXTRA_CA_CERTS trusting this program's throwaway
// certificate authority (the engine inherits the app's environment). Nothing outside this computer is contacted.
//
//   node scripts/window/fake-oauth.mjs <folder>     prints "READY <port>" once it listens; files written into <folder>:
//     ca.pem          the throwaway authority the engine must trust
//     requests.log    one line per request the engine made (method host path)
//
// What it answers (everything else: 404):
//   POST auth.openai.com/oauth/token                  code "badcode" -> 400; "secondgood" -> tokens for second.person@example.test; any other -> test.person@example.test
//   POST auth.openai.com/api/accounts/deviceauth/usercode   -> a device code
//   POST auth.openai.com/api/accounts/deviceauth/token      -> "not yet" once, then approved
import https from "node:https";
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const dir = path.resolve(process.argv[2] || ".");
fs.mkdirSync(dir, { recursive: true });
const sh = (args) => execFileSync("openssl", args, { cwd: dir, stdio: "ignore" });
sh(["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=LiOS test authority"]);
sh(["req", "-newkey", "rsa:2048", "-nodes", "-keyout", "leaf.key", "-out", "leaf.csr", "-subj", "/CN=auth.openai.com"]);
fs.writeFileSync(path.join(dir, "ext.cnf"), "subjectAltName=DNS:auth.openai.com,DNS:chatgpt.com,DNS:api.openai.com\n");
sh(["x509", "-req", "-in", "leaf.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial", "-out", "leaf.pem", "-days", "2", "-extfile", "ext.cnf"]);

const log = (line) => fs.appendFileSync(path.join(dir, "requests.log"), line + "\n");
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => `${b64({ alg: "none" })}.${b64(claims)}.sig`;
export const EMAIL = "test.person@example.test";
let polls = 0;

const tls = https.createServer({ key: fs.readFileSync(path.join(dir, "leaf.key")), cert: fs.readFileSync(path.join(dir, "leaf.pem")) }, (req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    log(`${req.method} ${req.headers.host} ${req.url}`);
    const json = (status, value) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(value)); };
    if (req.method === "POST" && req.url === "/oauth/token") {
      if (new URLSearchParams(body).get("code") === "badcode") return json(400, { error: "invalid_grant", error_description: "the code was refused" });
      const second = new URLSearchParams(body).get("code") === "secondgood"; // another person at the same provider
      const access = jwt({ exp: Math.floor(Date.now() / 1000) + 3600, "https://api.openai.com/auth": { chatgpt_account_id: second ? "acct_fake_2" : "acct_fake_1", chatgpt_plan_type: "plus" }, "https://api.openai.com/profile": { email: second ? "second.person@example.test" : EMAIL } });
      return json(200, { access_token: access, refresh_token: second ? "refresh-fake-2" : "refresh-fake", id_token: access, expires_in: 3600 });
    }
    if (req.method === "POST" && req.url === "/api/accounts/deviceauth/usercode") return json(200, { device_auth_id: "dev-1", user_code: "ABCD-1234", interval: 1 });
    if (req.method === "POST" && req.url === "/api/accounts/deviceauth/token") {
      polls += 1;
      return polls < 2 ? json(404, {}) : json(200, { authorization_code: "fakegood", code_verifier: "verifier-fake" });
    }
    json(404, {});
  });
});
tls.listen(0, "127.0.0.1", () => {
  const proxy = http.createServer((_, s) => { s.statusCode = 502; s.end(); });
  proxy.on("connect", (req, sock, head) => {
    log(`CONNECT ${req.url}`);
    const up = net.connect(tls.address().port, "127.0.0.1", () => { sock.write("HTTP/1.1 200 Connection Established\r\n\r\n"); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on("error", () => sock.destroy());
    sock.on("error", () => up.destroy());
  });
  proxy.listen(0, "127.0.0.1", () => console.log(`READY ${proxy.address().port}`));
});
