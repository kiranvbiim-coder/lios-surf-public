// Empty screen, composer and keyboard order in the real window (scripted model), for THEME=light|dark.
//  1. no Suite installed: greeting, "Add a Suite to get started", and the things to try are the folder's own (none names a Suite), placeholder "Type a message…", the model
//     behind ••• is a real name or "Choose a model" (never empty). Strict whole-window scan.
//  2. Tab order: the page's own sequential-focus order (tabbable elements in document order) is listed with names; Message, Send,
//     New chat and the profile (which opens Settings) must all be in it; each is focused and must show a visible focus ring (outline or the composer's ring).
//  3. a Suite installed (zip): New chat shows cards that are exactly that Suite's module.json examples.
//  4. SLOWREPLY: a message sent while the AI answers shows the "Queued" chip.
// usage: THEME=dark SHOTS=docs/design scripts/window/run-locked.sh ui-empty.mjs /tmp/ui-notes.zip   (zip from scripts/window/ui-make-suite.sh)
import { mkdirSync, writeFileSync } from "node:fs";
import { connect } from "./client.mjs";

const [home, zip] = process.argv.slice(2);
const w = await connect(home);
const theme = process.env.THEME || "light";
await w.debugEval(`document.documentElement.setAttribute('data-theme','${theme}');return 1`);
const project = `${home}/project`; mkdirSync(project, { recursive: true });
const expect = (c, m) => { if (!c) throw new Error(m); };
const shot = async (n) => { if (process.env.SHOTS) await w.screenshot(`${process.env.SHOTS}/real-13-${n}-${theme}.png`); };
const empty = () => w.debugEval(`return {cards:[...document.querySelectorAll('.home-row[data-example] .ellipsis')].map(e=>e.innerText),of:[...document.querySelectorAll('.home-row[data-example] small')].map(e=>e.innerText).filter(Boolean),add:[...document.querySelectorAll('.home-suites button')].map(e=>e.innerText),ph:document.querySelector('textarea[aria-label=Message]')?.placeholder??null}`);
try {
  await w.started();
  await w.answerDialogs([project, zip]);
  await w.click("Workspace"); await w.click("Choose another folder…"); await w.sleep(1500); await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.waitText("Add a Suite to get started", 20000);
  let e = await empty();
  expect(e.cards.includes("Write a short letter and save it here") && e.of.length === 0, "with no Suite installed the things to try are " + e.cards + "; of a Suite: " + e.of);
  expect(e.add.includes("Add a Suite to get started"), "no 'Add a Suite' button: " + e.add);
  expect(e.ph === "Type a message…", "placeholder is " + e.ph);
  const model = (await w.chatMenu()).find((l) => /^Model\b/.test(l))?.replace(/^Model\s*/, "");
  expect(model, "••• names no model");
  console.log(`no Suite: only the folder's own things to try, "Add a Suite to get started", placeholder ok, model "${model}"`);
  await w.assertWindowStrict(); console.log("no Suite: strict scan clean"); await shot("empty-none");

  // Keyboard order. Send is only tabbable with a draft, so type one first.
  await w.type("Message", "hello");
  const order = await w.debugEval(`
    const vis=e=>e.offsetParent!==null||getComputedStyle(e).position==='fixed';
    const name=e=>(e.getAttribute('aria-label')||e.innerText||e.placeholder||e.title||e.tagName).trim().split('\\n')[0].slice(0,50);
    const els=[...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')].filter(e=>!e.disabled&&e.tabIndex>=0&&vis(e)&&!e.hidden&&e.type!=='hidden');
    const out=[];
    for(const el of els){el.focus({focusVisible:true});const cs=getComputedStyle(el);const form=el.closest('form');
      const ring=(cs.outlineStyle!=='none'&&parseFloat(cs.outlineWidth)>0)||(form&&getComputedStyle(form).boxShadow!=='none'&&form.matches(':focus-within'));
      out.push({name:name(el),tag:el.tagName.toLowerCase(),ring:!!ring,focused:document.activeElement===el});}
    return out`);
  const names = order.map((o) => o.name);
  console.log("tab order:\n" + order.map((o, i) => `${i + 1}. ${o.name} [${o.tag}] ring=${o.ring}`).join("\n"));
  for (const need of ["Message", "Send", "New chat", "Profile and settings"]) expect(names.some((n) => n.includes(need)), `${need} is not reachable by Tab`);
  const bad = order.filter((o) => !o.focused || !o.ring);
  expect(bad.length === 0, "no visible focus ring or not focusable: " + bad.map((b) => b.name).join(", "));
  mkdirSync("docs/design", { recursive: true });
  writeFileSync(`docs/design/tab-order-empty-${theme}.json`, JSON.stringify(order, null, 1));
  await w.debugEval("const t=document.querySelector('textarea[aria-label=Message]');const s=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;s.call(t,'');t.dispatchEvent(new Event('input',{bubbles:true}));return 1");

  // A Suite installed: its own examples become the cards.
  // Installing from a zip is a Developer-view control (ordinary people use the directory), so the view is switched on for the install only.
  const dev = (on) => w.debugEval(`localStorage.setItem(window.__liosDevStorageKey,'${on ? 1 : 0}');window.dispatchEvent(new Event('lios-dev'));return 1`);
  await dev(true); await w.sleep(300);
  await w.type("Message", "/modules"); await w.click("Send"); await w.waitText("Add a Suite from a zip file", 10000);
  await w.click("Add a Suite from a zip file"); await w.waitText("Yes, install", 60000);
  await w.click("Yes, install"); await w.waitText("Switch off", 60000); await w.closeSettings();
  await dev(false); await w.sleep(300);
  await w.click("New chat"); await w.sleep(1500);
  for (let i = 0; i < 60 && (await w.text()).includes("ready…"); i++) await w.sleep(500);
  await w.waitText("Add a note: buy milk", 5000).catch(() => {});
  e = await empty();
  const want = ["Add a note: buy milk", "Add a note: call Priya on Monday", "Show me my notes"];
  expect(e.cards.length > 0 && e.cards.every((c) => want.includes(c)) && e.cards.includes("Add a note: buy milk"), "cards are not the Suite's examples: " + e.cards);
  expect(!e.add.includes("Add a Suite to get started"), "'Add a Suite' still offered with a Suite installed");
  console.log("Suite installed: cards = " + JSON.stringify(e.cards)); await w.assertWindowStrict(); await shot("empty-cards");

  // Queued chip while the AI is answering.
  await w.type("Message", "SLOWREPLY tell me a story"); await w.click("Send"); await w.sleep(600);
  await w.type("Message", "and then?"); await w.click("Send");
  await w.waitText("Queued", 10000);
  const chip = await w.debugEval("return document.querySelector('[data-testid=queued-chip]')?.innerText??null");
  expect(/Queued$/.test(chip ?? ""), "the card over the message box says " + chip);
  console.log('message sent while answering: chip "Queued"'); await shot("queued");
  console.log("PASS: empty state, composer, tab order and Queued chip (" + theme + ")");
} catch (err) { console.log("FAIL:", err.message); try { await w.screenshot("/tmp/lios-empty-fail.png"); } catch {} process.exitCode = 1; }
w.close();
