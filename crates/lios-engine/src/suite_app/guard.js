// The thin layer's preload for a Suite that is an app of its own (suite_app.rs): loaded before the app's server, on the engine run as a JavaScript
// runtime. No file of the app is changed. The key comes on standard input, so that it stands in no command line, variable or file; without it
// nothing starts. After this:
//   - every request must carry the key, which only LiOS holds, else it is answered 403;
//   - the app's doors listen on this computer only;
//   - the usual ways to start another program, to call another computer or to open a second door are closed.
// It is not a sandbox: the app's own code runs as the person. It closes what the app offers and what an app does by mistake; where the system can
// wall the whole process in (macOS), suite_app.rs does that too.
"use strict";
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const http2 = require("node:http2");
const net = require("node:net");
const tls = require("node:tls");
const dgram = require("node:dgram");
const childProcess = require("node:child_process");
const threads = require("node:worker_threads");

const first = Buffer.alloc(256);
const key = first.toString("utf8", 0, fs.readSync(0, first)).split("\n")[0].trim();
if (key.length < 32) {
  process.stderr.write("lios-guard: no key, so the app is not started\n");
  process.exit(78);
}
// LiOS holds the other end of standard input open: when LiOS ends, however it ends, so does the app.
if (process.env.LIOS_ENDS_WITH_STDIN === "1") {
  process.stdin.on("end", () => process.exit(0));
  process.stdin.on("close", () => process.exit(0));
  process.stdin.resume();
}
const closed = (what) => function () { throw new Error(`${what} is closed inside LiOS`); };
const own = (host) => host === undefined || host === null || host === "" || /^(localhost|127\.0\.0\.1|::1|\[::1\])$/i.test(String(host));
const away = () => new Error("The internet is closed to this app inside LiOS");
/** Every host an outgoing call names, in any of its arguments; each must be this computer. */
const here = (args) => args.every((a) => {
  if (a instanceof URL) return own(a.hostname);
  if (typeof a === "string") return !/^[a-z][a-z0-9+.-]*:\/\//i.test(a) || own(new URL(a).hostname);
  if (a && typeof a === "object") return own(a.hostname) && own(a.host?.replace?.(/:\d+$/, "")) && !a.socketPath && !a.path?.startsWith?.("\\\\");
  return true;
});
/** A function that is put in place and cannot be put back. */
const put = (of, name, value) => Object.defineProperty(of, name, { value, writable: false, configurable: false, enumerable: true });

// The door: asked before the app sees anything.
const emit = http.Server.prototype.emit;
put(http.Server.prototype, "emit", function (name, req, res) {
  if (name === "request" || name === "upgrade" || name === "connect") {
    if (req.headers["x-lios-key"] !== key) {
      if (name === "request") { res.writeHead(403, { "content-type": "text/plain" }); res.end("closed"); }
      else res.destroy?.();
      return true;
    }
    delete req.headers["x-lios-key"];
  }
  return emit.apply(this, arguments);
});

// Whatever address the app names, its doors stand on this computer only. An HTTP server has a listen of its own here, beside the plain one.
// The runtime builds its Node servers on Bun.serve and Bun.listen, so those two work only while such a listen is under way.
let listening = false;
for (const server of [net.Server.prototype, http.Server.prototype]) {
  const listen = server.listen;
  put(server, "listen", function (...args) {
    const done = typeof args.at(-1) === "function" ? args.pop() : undefined;
    const first = args[0];
    const port = typeof first === "object" && first !== null ? first.port : first;
    if (typeof port !== "number" && !/^\d+$/.test(String(port ?? 0))) return closed("A door of this kind").call(this);
    const options = { port: Number(port ?? 0), host: "127.0.0.1" };
    listening = true;
    try { return done ? listen.call(this, options, done) : listen.call(this, options); }
    finally { listening = false; }
  });
}
for (const name of ["serve", "listen"]) {
  const real = Bun[name];
  put(Bun, name, function (options) {
    if (!listening) return closed("A door of this kind").call(this);
    return real.call(Bun, { ...options, hostname: "127.0.0.1" });
  });
}
// Doors for other devices, and doors that would not ask for the key.
for (const [of, names] of [[https, ["createServer"]], [tls, ["createServer"]], [http2, ["createServer", "createSecureServer", "connect"]], [dgram, ["createSocket"]]]) {
  for (const name of names) put(of, name, closed("A door of this kind"));
}
for (const server of [https.Server.prototype, tls.Server.prototype]) put(server, "listen", closed("A door for other devices"));

// No other program, and no thread of the app's own without this guard.
for (const name of ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]) put(childProcess, name, closed("Starting another program"));
put(threads, "Worker", closed("A second thread"));
globalThis.Worker = closed("A second thread");
for (const name of ["spawn", "spawnSync", "$"]) put(Bun, name, closed("Starting another program"));
put(Bun, "udpSocket", closed("A door of this kind"));
put(Bun, "connect", closed("A plain connection"));

// No other computer.
const connect = net.Socket.prototype.connect;
put(net.Socket.prototype, "connect", function (...args) {
  // net itself passes its arguments on as one list.
  const list = Array.isArray(args[0]) ? args[0] : args;
  if (!here(list) || (typeof list[0] === "number" && typeof list[1] === "string" && !own(list[1]))) throw away();
  return connect.apply(this, args);
});
for (const name of ["connect", "createConnection"]) {
  const real = net[name];
  put(net, name, function (...args) {
    if (!here(args) || (typeof args[0] === "number" && typeof args[1] === "string" && !own(args[1]))) throw away();
    return real.apply(this, args);
  });
}
put(tls, "connect", closed("A plain connection"));
for (const module of [http, https]) {
  for (const name of ["request", "get"]) {
    const real = module[name];
    put(module, name, function (...args) {
      if (!here(args)) throw away();
      return real.apply(this, args);
    });
  }
}
const fetch_ = globalThis.fetch;
const ownFetch = (input, init) => {
  const at = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!own(at.hostname) || init?.unix || init?.proxy) return Promise.reject(away());
  return fetch_(input, init);
};
// Bun.fetch cannot be changed, so it stays open here; the system's wall (where there is one) is what stops it.
globalThis.fetch = ownFetch;
globalThis.WebSocket = closed("A connection of this kind");
globalThis.EventSource = closed("A connection of this kind");
process.stdout.write("lios-guard: on\n");
