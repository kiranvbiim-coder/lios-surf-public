import { connect } from "./client.mjs";
const w = await connect(process.argv[2]);
console.log("ping", JSON.stringify(await w.ping()));
const t = await w.text();
console.log("window shows:\n" + t.slice(0, 400));
const shot = await w.screenshot("/tmp/lios-win-shot.png");
console.log("shot", JSON.stringify(shot));
w.close();
