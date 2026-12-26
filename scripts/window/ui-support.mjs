// Settings > Help > "Make a support file" in the real window (scripted model), for THEME=light|dark.
//  1. Canaries (a key, a bearer token, an email address, a home path, a password, a web address with a key) are planted in the app
//     log, a Suite's log, the gateway audit lines, the host's audit lines and the model settings, in the app's data folder.
//  2. The button is clicked; the window says where the file is (a folder word and a file name, no path).
//  3. The zip is found in the person's Downloads folder, listed and read with `unzip -p`, and every file is scanned: no canary,
//     no home folder (the throwaway HOME), no raw chat file; the expected files are all there.
//  4. The strict whole-window scan is clean on the Help section before and after.
// usage: THEME=dark SHOTS=docs/design scripts/window/run-locked.sh ui-support.mjs   (screenshots real-40-support-<theme>.png)
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-40-${n}-${theme}.png`); };

const KEY = "sk-canary0123456789abcdefABCDEF", BEARER = "abcDEF123456789xyzCANARY", EMAIL = "zed.user@example.com", PASSWORD = "hunter2hunter2";
const OTHER_HOME = "/Users/zed_user";
// Two lines: a header line is hidden to its end, so the other things sit on a line of their own to be seen being cleaned.
const lineA = `${KEY} Authorization: Bearer ${BEARER}`;
const lineB = `mail ${EMAIL} at ${home}/Documents/secret-project/notes.txt and ${OTHER_HOME}/x password=${PASSWORD} https://user:pw99@example.com/data?api_key=zzz999#frag`;
const planted = `${lineA}\n${lineB}`;
const asJson = `{"outcome":"${lineA}"}\n{"outcome":"${lineB}"}\n`;
const CANARIES = [KEY, BEARER, EMAIL, PASSWORD, "pw99", "zzz999", "#frag", OTHER_HOME, home];

try {
  await w.started();
  await w.answerDialogs([project]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(2000);
  const data = `${home}/Library/Application Support/com.examplecompany.lios-surf`;
  mkdirSync(`${data}/gateway/notes/logs`, { recursive: true });
  mkdirSync(`${data}/module-audit`, { recursive: true });
  writeFileSync(`${data}/host.log`, `2026-01-01 00:00:00 ${lineA}\n2026-01-01 00:00:01 ${lineB}\n`, { flag: "a" });
  writeFileSync(`${data}/gateway/notes/logs/server.log`, `${planted}\n`);
  writeFileSync(`${data}/gateway/notes/gateway-audit.jsonl`, asJson);
  writeFileSync(`${data}/module-audit/notes.jsonl`, `${JSON.stringify({ atMs: 1, module: "notes", server: "s", tool: "put", args: lineA, ok: true, ms: 2, output: lineB })}\n`);
  writeFileSync(`${data}/settings.json`, JSON.stringify({ endpoint: { baseUrl: `https://api.example.com/v1?key=${KEY}`, modelId: "m", displayName: EMAIL }, apiKey: KEY }));

  await w.settings("help");
  await w.waitText("Make a support file", 5000);
  await w.assertWindowStrict(); console.log("Settings > Help: strict scan clean before");
  await shot("support-before");
  await w.click("Make a support file");
  await w.waitText("Saved in your Downloads folder as LiOS-Surf-support-", 20000);
  const said = (await w.text()).match(/Saved in your Downloads folder as (\S+\.zip)/);
  expect(said, "the window does not name the file");
  await w.assertWindowStrict(); console.log("Settings > Help: strict scan clean after, the window says: " + said[0]);
  await shot("support-after");

  const zips = readdirSync(`${home}/Downloads`).filter((n) => n.endsWith(".zip"));
  expect(zips.length === 1 && zips[0] === said[1], `Downloads holds ${zips} but the window said ${said[1]}`);
  const zip = `${home}/Downloads/${zips[0]}`;
  const names = execFileSync("unzip", ["-Z1", zip], { encoding: "utf8" }).trim().split("\n");
  console.log("the zip holds: " + names.join(", "));
  for (const want of ["README.txt", "versions.txt", "suites.txt", "settings.txt", "app-log/host.log", "suite-logs/notes-server.log", "gateway-audit/notes.jsonl", "audit/notes.jsonl"]) expect(names.includes(want), `${want} is not in the zip`);
  expect(!names.some((n) => /chat|session|transcript|\.jsonl$/.test(n) && !n.startsWith("audit/") && !n.startsWith("gateway-audit/")), "a chat-like file is in the zip: " + names);
  let total = 0;
  for (const n of names) {
    const text = execFileSync("unzip", ["-p", zip, n], { encoding: "utf8" });
    total += text.length;
    for (const c of CANARIES) expect(!text.includes(c), `${JSON.stringify(c)} survived in ${n}:\n${text.slice(0, 600)}`);
  }
  const all = names.map((n) => execFileSync("unzip", ["-p", zip, n], { encoding: "utf8" })).join("\n");
  expect(all.includes("mail [email] at [path ") && !all.includes("secret-project"), "the paths or the email are not hidden:\n" + all.slice(0, 1500));
  expect(/LiOS-Surf \d+\.\d+\.\d+/.test(all), "no version in the zip");
  console.log(`PASS: the support file (${names.length} files, ${total} characters) was made from the Help button and holds none of ${CANARIES.length} planted secrets (key, bearer token, email, password, web-address key, home paths)`);
} catch (e) { console.log("FAIL:", e.message); try { await w.screenshot("/tmp/lios-support-fail.png"); } catch {} process.exitCode = 1; }
w.close();
