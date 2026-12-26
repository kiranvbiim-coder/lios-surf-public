import { type ReactNode, useLayoutEffect, useState } from "react";
import { getDensity, setDensity, setMoreContrast, setSolid, type Density } from "../theme";
import { AskFirst } from "./AskFirst";
import { Menu } from "./Menu";
import { Badge, Bar, Button, Card, DataList, DataRow, Field, Fold, IconButton, Kbd, Notice, Page, Row, State, Switch, Tabs, TextArea, Tick } from "./parts";
import { type Choice, Select } from "./Select";
import { Sheet } from "./Sheet";
import { Diff, Exact, Question, Step, Tip } from "./work";
import "./gallery.css";

const LONG = "A very long name that somebody gave to this thing, with, among others, Donaudampfschifffahrtsgesellschaftskapitänsmütze in it";
const few: Choice[] = [{ id: "a", label: "Ask me before every change" }, { id: "b", label: "Act on its own", detail: "It still asks before it sends anything out." }, { id: "c", label: "Only read", disabled: true, detail: "Your administrator has switched this off." }];
const many: Choice[] = Array.from({ length: 200 }, (_, i) => ({ id: `m${i}`, label: i === 7 ? LONG : `Model ${i + 1}`, detail: `Fits ${i + 1},000 words`, group: ["Claude", "ChatGPT", "On this computer", "Others"][Math.floor(i / 50)] }));
for (const n of [1, 2]) many.push({ id: `off${n}`, label: `Switched off ${n}`, group: "Others", disabled: true });
const nothing = () => {};

/** Hover, focus and pressed can be looked at only one at a time and never in a picture: here the kit's own rules for them are given a second time, for what stands in a cell of that name. */
function useShownStates() {
  useLayoutEffect(() => {
    const sheet = document.createElement("style"), ON = ":is(button, input, textarea, select, a)";
    const out: string[] = [];
    const read = (rules: CSSRuleList) => { for (const r of rules) {
      if (r instanceof CSSStyleRule) {
        if (!/:(hover|active|focus(-visible)?)/.test(r.selectorText)) continue;
        for (const [name, pseudo] of [["hover", /:hover/g], ["active", /:active/g], ["focus", /:focus(-visible)?(?![\w-])/g]] as const) if (pseudo.test(r.selectorText)) out.push(`${r.selectorText.replace(pseudo, `:is(.kg-${name} *)${/^:focus/.test(r.selectorText) ? ON : ""}`)} { ${r.style.cssText} }`);
      }
    } };
    for (const s of document.styleSheets) try { read(s.cssRules); } catch { /* another site's sheet */ }
    sheet.textContent = out.join("\n");
    document.head.append(sheet);
    return () => sheet.remove();
  }, []);
}

const Cell = ({ name, as, children }: { name: string; as?: "hover" | "active" | "focus"; children: ReactNode }) => <div className="kg-cell"><small>{name}</small><div className={`kg-it${as ? ` kg-${as}` : ""}`}>{children}</div></div>;
/** One part in its seven states, side by side. */
function States({ of, wide, never = [], draw }: { of: string; wide?: "two" | "wide"; /** States this part does not have. */ never?: ("off" | "pressed")[]; draw: (state: { disabled?: boolean; busy?: boolean; failed?: boolean }) => ReactNode }) {
  return <Part name={of}><div className={`kg-states ${wide ?? ""}`}>
    <Cell name="At rest">{draw({})}</Cell><Cell name="Under the pointer" as="hover">{draw({})}</Cell><Cell name="Keyboard on it" as="focus">{draw({})}</Cell>{!never.includes("pressed") && <Cell name="Pressed" as="active">{draw({})}</Cell>}
    {!never.includes("off") && <Cell name="Off">{draw({ disabled: true })}</Cell>}<Cell name="Busy">{draw({ busy: true })}</Cell><Cell name="Went wrong">{draw({ failed: true })}</Cell>
  </div></Part>;
}
const Part = ({ name, children }: { name: string; children: ReactNode }) => <section className="kg-part"><h2>{name}</h2>{children}</section>;

/** Every part of the kit in every state, in development only (`/?kit`), for the page check and to look at. */
export function Gallery() {
  useShownStates();
  const [picked, setPicked] = useState<Record<string, string>>({ few: "a", many: "m3" });
  const [on, setOn] = useState(true), [tab, setTab] = useState("one"), [some, setSome] = useState<boolean | "some">("some"), [way, setWay] = useState("ask"), [sheet, setSheet] = useState<null | "small" | "medium" | "large">(null);
  const [words, setWords] = useState("Quarterly report");
  const pick = (k: string) => (id: string) => setPicked((p) => ({ ...p, [k]: id }));
  const look = document.documentElement.dataset;
  const [, again] = useState(0);
  const set = <T,>(what: (v: T) => void) => (v: T) => { what(v); again((n) => n + 1); };
  return (
    <main className="kg">
      <div className="kg-bar">
        <label>Light <Select dense label="Light" value={look.state ?? "rest"} choices={[{ id: "rest", label: "At rest" }, { id: "ask", label: "Needs a yes" }, { id: "fault", label: "Out" }]} onChange={set((v: string) => { look.state = v; })} /></label>
        <label>Rows <Select dense label="Rows" value={getDensity()} choices={[{ id: "calm", label: "Calm" }, { id: "balanced", label: "Balanced" }, { id: "compact", label: "Compact" }]} onChange={set((v: string) => setDensity(v as Density))} /></label>
        <label>More contrast <Switch label="More contrast" on={look.contrast === "more"} onChange={set(setMoreContrast)} /></label>
        <label>Nothing see-through <Switch label="Nothing see-through" on={look.transparency === "reduced"} onChange={set(setSolid)} /></label>
      </div>
      <div className="k-gallery kg-in">
        <Part name="Type">
          <p className="type-title">Compare the two offers</p><p className="type-heading">What the files say</p>
          <p className="type-body">The second offer is 4,120 euros cheaper over three years, but it leaves out the training. I read both files to the end; the figures are from page 4 and page 11.</p>
          <div className="kg-line"><span className="type-label">Ask me first</span><span className="type-label">Files changed</span><code className="type-code">reports/2026/offer-0O1l.md</code><time className="type-time">00:01:11</time><Kbd keys="mod+k" /><Kbd keys="mod+shift+enter" /></div>
        </Part>
        <Part name="Surfaces"><div className="kg-swatches"><div className="kg-canvas">canvas</div><div className="kg-rail">rail</div><div className="kg-stage">stage</div><div className="kg-elevated">elevated</div><div className="kg-overlay">overlay</div><div className="kg-solid">accent</div><div className="kg-warning">needs a yes</div><div className="kg-danger">takes away</div></div></Part>

        <States of="The one main button" draw={(s) => <Button main {...s}>Start</Button>} />
        <States of="The first thing to do, where nothing is asked" draw={(s) => <Button ink {...s}>Open</Button>} />
        <States of="Button" draw={(s) => <Button {...s}>Open file</Button>} />
        <States of="Quiet button" draw={(s) => <Button quiet {...s}>Not now</Button>} />
        <States of="Button that takes away" draw={(s) => <Button danger {...s}>Remove</Button>} />
        <States of="Only a sign" draw={(s) => <IconButton icon="copy" label="Copy" {...s} />} />
        <States of="Switch, on" draw={(s) => <Switch label="Shown on" on onChange={nothing} {...s} />} />
        <States of="Switch, off" draw={(s) => <Switch label="Shown off" on={false} onChange={nothing} {...s} />} />
        <States of="Tick" draw={({ disabled, busy, failed }) => <Tick on={!failed} disabled={disabled || busy} onChange={nothing} error={failed ? "Needed to go on" : undefined}>I agree</Tick>} />
        <States of="List to choose from" draw={(s) => <Select label="Shown" value="a" choices={few} onChange={nothing} {...s} />} />
        <States of="Field" wide="two" draw={({ failed, ...s }) => <Field label="Name of the set" value="Finance" says="You will see it in the list of models." error={failed ? "There is a set with this name already." : undefined} onChange={nothing} {...s} />} />
        <States of="Several lines" wide="two" draw={({ failed, ...s }) => <TextArea label="What should it always know?" rows={3} value="Amounts are in euros." error={failed ? "It could not be saved. Try again." : undefined} onChange={nothing} {...s} />} />
        <States of="Tab" wide="two" draw={({ disabled, busy, failed }) => <Tabs label="Shown tabs" value="b" onChange={nothing} tabs={[{ id: "a", label: "Result", disabled }, { id: "b", label: "Changes", count: busy ? undefined : 3, failed }]} />} />
        <States of="Line that opens" wide="two" never={["off"]} draw={({ busy, failed }) => <Fold title="What was used" note={busy ? "Asking…" : failed ? "Could not be read" : "12 dollars"}>Text</Fold>} />
        <States of="Row" wide="wide" draw={({ failed, ...s }) => <Row title="Name my chats" says="A small extra request for each new chat." error={failed ? "It could not be saved. Nothing was changed." : undefined}><Switch label="Shown row" on onChange={nothing} failed={failed} {...s} /></Row>} />
        <States of="Facts" wide="wide" never={["off", "pressed"]} draw={({ busy, failed }) => <DataList label="Shown facts"><DataRow name="Folder" mono value="~/Reports/2026" busy={busy} error={failed ? "It is not there any more" : undefined}><IconButton dense icon="copy" label="Copy the folder" /></DataRow><DataRow name="Files" value="1,204" busy={busy} /></DataList>} />

        <Part name="Badges and keys"><div className="kg-line"><Badge>Built in</Badge><Badge kind="active">In use now</Badge><Badge kind="success">Checked</Badge><Badge kind="warning">Can change files</Badge><Badge kind="danger">Refused</Badge><Kbd keys="mod+enter" /><Kbd keys="esc" /></div></Part>
        <Part name="Menus and sheets"><div className="kg-line">
          <Menu label="More" icon="more" items={[{ id: "copy", label: "Copy last reply", icon: "copy", keys: "mod+c", onPick: nothing }, { id: "fork", label: "Go on in a copy", icon: "swap", onPick: nothing }, { id: "back", label: "Go back", icon: "retry", disabled: true, says: "Nothing was changed yet.", onPick: nothing }, "line", { id: "clear", label: "Delete this chat", icon: "x", danger: true, onPick: nothing }]} />
          <Menu label="How much it thinks" items={["Off", "Low", "High"].map((l) => ({ id: l, label: l, on: way === l, onPick: () => setWay(l) }))}>Thinks: high</Menu>
          {(["small", "medium", "large"] as const).map((s) => <Button key={s} onClick={() => setSheet(s)}>Open a {s} sheet</Button>)}
          <AskFirst label="Discard" question="Move notes.md to the Trash?" yes="Yes, move it" no="Keep it" onYes={nothing} />
        </div></Part>

        <Tabs label="Subjects" value={tab} onChange={setTab} tabs={["one", "two", "three", "four", "five", "six", "seven", "eight"].map((id) => ({ id, label: `Subject ${id}` }))} />
        <Card title="Rows">
          <Row title="What the AI may change" says="Holds for every chat from now on."><Select label="What the AI may change" value={picked.few} choices={few} onChange={pick("few")} /></Row>
          <Row title="Model" says="Answers the next message."><Select label="Model" value={picked.many} choices={many} onChange={pick("many")} /></Row>
          <Row title={LONG} says={LONG}><Select label="Nothing chosen" value={null} choices={[]} none="There is none yet" onChange={nothing} dense /></Row>
          <Row title="Name my chats" says="A small extra request for each new chat."><Switch label="Name my chats" on={on} onChange={setOn} /></Row>
          <Row title="Percent left"><Field short label="Percent left" labelHidden inputMode="numeric" value="25" onChange={nothing} /></Row>
          <Row dense title="Fast" says="Small jobs, where speed counts"><Select dense label="Fast" value="a" choices={few} onChange={nothing} /></Row>
        </Card>
        <Card title="Choosing">
          <Tick on={some} onChange={setSome}>All eleven files</Tick>
          <Tick on onChange={nothing}>{LONG}</Tick>
          <Field label="Name" value={words} onChange={setWords} placeholder="A name, for example Finance" />
        </Card>
        <Card title="Use">
          <div className="k-stack"><Bar label="This week" left={68} detail="Starts again on Monday at 9:00" /><Bar label="These five hours" left={9} /><Bar compact label="7 days" left={41} says="41% left, new on 26 Dec 09:00" /><Bar compact label="5 hours" left={0} says="Used up, new at 14:00" /><Bar compact label="Credit" left={null} /></div>
          <Fold title="What was used" note="12 dollars"><p className="k-says">About 12 dollars in 41 chats.</p></Fold>
        </Card>
        <Part name="Saying">
          <Notice>The change holds from the next chat on.</Notice>
          <Notice kind="warning" actions={<><Button dense>Sign in again</Button><Button quiet dense>Not now</Button></>}>The sign-in ends tomorrow.</Notice>
          <Notice kind="error" actions={<Button dense>Try again</Button>}>The file could not be read. Nothing was changed.</Notice>
          <div className="kg-states two">
            <State kind="empty" title="No skills yet" says="A skill teaches the AI how you do something. Add one from a folder."><Button>Add a skill</Button></State>
            <State kind="loading" title="Reading your skills…" />
            <State kind="loading" title="Reading your skills…" rows={4} />
            <State kind="error" title="Your skills could not be read" says="The folder is not there any more."><Button>Try again</Button></State>
          </div>
        </Part>
        <Part name="A piece of work"><div className="kg-states wide">
          <div><Step state="done" title="Read 3 fact sheets" time="4s" /><Step state="failed" title="Open budget.xlsx" time="1s" /><Step state="waits" title="Change one number" time="0:15" /><Step state="running" title="Writing the page" time="0:42" live="bond-funds.docx · What I would ask" /><Step state="next" title="Make a PDF to send" /></div>
          <div className="k-stack"><p>The yield is <Tip source says="corporate-select.pdf" where="page 1">7.61%</Tip>.</p><Diff file="notes.md" lines={[{ kind: "removed", at: 5, text: "Thursday, 10:00" }, { kind: "added", at: 5, text: "Thursday, 11:00" }]} /></div>
          <Question grave="Needs your yes" title="Change one number in your spreadsheet" exact={<Exact>{"fund-costs-2026.xlsx\n0.32% → 0.38%"}</Exact>} back="You can undo this afterwards." answers={<><Button main big keys="mod+enter">Yes, change it</Button><Button big>No</Button></>} />
          <Question kind="lost" grave="Cannot be undone" title="Empty the Trash of this folder" exact={<Exact>14 files, 82 MB</Exact>} answers={<><Button danger big>Empty it</Button><Button big>Keep</Button></>} />
        </div></Part>
        <Part name="A page"><div className="kg-page"><Page title="Settings" actions={<IconButton icon="more" label="More about settings" />} foot={<><Button quiet>Cancel</Button><Button>Save</Button></>}><Row title="Language"><Select label="Language" value="a" choices={[{ id: "a", label: "English" }]} onChange={nothing} /></Row></Page></div></Part>
        <Part name="Glass, over the worst that can be under it"><div className="kg-glass"><div className="hud-glass"><Badge kind="active">Working</Badge><time className="type-time">00:01:11</time><Button quiet dense>Queue</Button><Button quiet dense>Stop</Button></div></div></Part>
        <Part name="Springs: snappy, smooth, bouncy (put the pointer here)"><div className="kg-spring" tabIndex={0}><div /><div /><div /></div></Part>
      </div>
      {sheet && <Sheet title="Account and model" size={sheet} onClose={() => setSheet(null)} tabs={sheet === "small" ? undefined : <Tabs label="Parts of the sheet" value={tab === "two" ? "two" : "one"} onChange={setTab} tabs={[{ id: "one", label: "Accounts" }, { id: "two", label: "Models" }]} />} foot={<><Button quiet onClick={() => setSheet(null)}>Cancel</Button><Button main onClick={() => setSheet(null)}>Save</Button></>}>
        <Card><Row title="Main model" says="Answers you in the chat."><Select label="Main model" value={picked.many} choices={many} onChange={pick("many")} /></Row><Row title="Name my chats"><Switch label="Name chats" on={on} onChange={setOn} /></Row></Card>
      </Sheet>}
    </main>
  );
}
