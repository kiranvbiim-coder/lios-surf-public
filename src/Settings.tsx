import { Asks } from "./pageParts";
import { newLook } from "./newlook/look";
import { isPlan, mustAsk, RISK_VERSION, RISK_WORDS } from "./signinRisk";
import { LearntRow } from "./LearntRow";
import { setNextSuggests, useNextSuggests } from "./nextMessage";
import { newsOn, setNewsOn } from "./news/items";
import { setYourName, useYourName } from "./yourName";
import { AskFirst } from "./kit/AskFirst";
import { quiet } from "./failed";
import { noticesNamed, noticesOn, setNoticesNamed, setNoticesOn } from "./useNotices";
import { noticeState, type NoticeState } from "./ipc";
import { orElse } from "./failed";
import { humanErrorOr } from "./humanError";
import { type May, mayAfter, mayNow, setMay, useControl } from "./control";
import { useEffect, useRef, useState } from "react";
import { chatControlsWords, type ChatControlsView } from "./steps";
import type { Motion } from "./motion";
import { type Density, type TextSize, getDensity, getMoreContrast, getMotion, getSolid, getTextSize, setDensity, setMoreContrast, setMotion, setSolid, setTextSize, getLetters, getWords, setLetters, setWords, type Letters, type Words } from "./theme";
import { useDevView } from "./devView";
import { setShowsAll, showsAll } from "./expandAll";
import { MAY_SAYS, ux } from "./uxText";
import { dismissSignIn, useSignIn } from "./signin";
import { Accounts, AccountsHead, useLeft } from "./Accounts";
import { Badge, Button, Card, Field, Fold, Notice, Row, State, Switch } from "./kit/parts";
import { Select } from "./kit/Select";
import { setNamesHidden, useNamesHidden, withoutNames } from "./accountNames";
import { accountName, providerOf } from "./accountsLogic";
import { cardAction, connectedLine, keyBoxType, modelLine, pasteLinkVisible, pasteVisible, visibleCards, waitingLine } from "./signinLogic";
import { getChatControls, type AccountCard, type EndpointSettings, type SignedIn, accountCancel, accountCards, accountKept, accountList, accountLogin, signinAgree, signinSwitch, signinTerms, type SigninTerms, accountLogout, accountPaste, sessionView, clearApiKey, getSettings, saveSettings, setAiPaused } from "./ipc";
import { setSuggests, useSuggests } from "./Suggested";

/** Several accounts of one provider: which one to sign out of. All of them only after a second question. */
export function SignOut({ title, accounts, asking, busy, onOne, onAskAll, onAll, onClose }: { title: string; accounts: SignedIn[]; asking: boolean; busy: boolean; onOne: (id: number) => void; onAskAll: (ask: boolean) => void; onAll: () => void; onClose: () => void }) {
  const hidden = useNamesHidden();
  return (
    <div role="group" aria-label={`Sign out of ${title}`} data-testid="sign-out">
      {asking ? <>
        <p>Sign out of all {accounts.length} accounts? You will have to sign in again to use any of them.</p>
        <div className="provider-line"><span><Button disabled={busy} onClick={onAll}>Sign out of all {accounts.length}</Button> <Button quiet disabled={busy} onClick={() => onAskAll(false)}>Keep them</Button></span></div>
      </> : <>
        <p className="k-says">Which account do you want to sign out of? The others stay signed in.</p>
        {accounts.map((a, i) => (
          <div key={a.id} className="provider-line">
            <span>{accountName(a, i, hidden)}{a.active && <> <Badge kind="active">in use now</Badge></>}{a.detail && !hidden && <span className="k-says"> {a.detail}</span>}</span>
            <Button disabled={busy} aria-label={`Sign out ${accountName(a, i, hidden)}`} onClick={() => onOne(a.id)}>Sign out</Button>
          </div>
        ))}
        <div className="provider-line"><Button quiet disabled={busy} onClick={() => onAskAll(true)}>Sign out of all {accounts.length}…</Button><Button quiet onClick={onClose}>Close</Button></div>
      </>}
    </div>
  );
}

/** Account: one click to sign in. The browser opens, the person approves, and this window connects and picks a model by itself.
 *  Nothing is typed on the normal path; pasting a code is a small link for when the browser cannot reach this computer. */
export function Account({ canSignIn, onModels }: { canSignIn: boolean; onModels: () => void }) {
  const dev = useDevView();
  const signIn = useSignIn();
  const hidden = useNamesHidden();
  const [cards, setCards] = useState<AccountCard[] | null>(null);
  const [people, setPeople] = useState<Record<string, SignedIn[]>>({});
  const [kept, setKept] = useState<Record<string, number>>({});
  const [keptUnread, setKeptUnread] = useState<string | null>(null); // the list is then shown without a choice, and choosing still works
  const [modelProvider, setModelProvider] = useState<string | null>(null);
  const [working, setWorking] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [code, setCode] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<{ id: string; asking: boolean } | null>(null);
  const anyone = Object.values(people).some((p) => p.length > 0);
  const { left, ask } = useLeft(anyone);

  const reload = async () => {
    const [c, v, k] = await Promise.all([accountCards(), sessionView().catch(orElse(null, "without a chat no model is in use yet")), accountKept().then((k) => { setKeptUnread(null); return k; }, (e) => { setKeptUnread(String(e)); return {} as Record<string, number>; })]);
    const lists = await Promise.all(c.filter((x) => x.connected && x.group !== "developer").map(async (x) => [x.id, await accountList(x.id)] as const));
    setPeople(Object.fromEntries(lists)); setKept(k); setCards(c);
    setModelProvider(v?.model?.provider ?? null);
  };
  useEffect(() => { if (canSignIn) void reload().catch((e) => setError(String(e))); }, [canSignIn, signIn.phase]);
  // The chat went on with another account while this stands open: which one is chosen is read again.
  useEffect(() => { const again = () => void reload().catch((e) => setError(String(e))); window.addEventListener("lios-account-note", again); return () => window.removeEventListener("lios-account-note", again); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const busy = useRef(false); // a second click in the same moment must not start a second sign-in
  const [terms, setTerms] = useState<SigninTerms | null>(null), [risk, setRisk] = useState<string | null>(null);
  useEffect(() => { void signinTerms().then(setTerms, (e) => setError(humanErrorOr(e, "Which companies are switched off could not be read."))); }, []);
  const use = async (id: string, on: boolean) => {
    try { await signinSwitch(id, on); setTerms(await signinTerms()); } catch (e) { setError(humanErrorOr(e, "That could not be changed. Try again.")); }
  };
  const start = async (id: string) => {
    if (busy.current) return;
    const card = (cards ?? []).find((c) => c.id === id);
    if (card && isPlan(card)) {
      // Read now, not from what was read when the page opened: the answer decides whether anything is sent.
      const now = await signinTerms().catch((e) => { quiet("the words are then shown again before anything is sent")(e); return null; });
      if (!now || mustAsk(card, now)) return setRisk(id);
    }
    busy.current = true;
    setWorking(id); setLast(id); setError(null); setPasteOpen(false); setCode("");
    try { await accountLogin(id); } catch (e) { setError(humanErrorOr(e, "Signing in did not work. Try again.")); } finally { busy.current = false; setWorking(null); }
  };
  const signOut = async (id: string, account: number | null) => {
    setWorking(id); setError(null);
    try {
      await accountLogout(id, account);
      dismissSignIn();
      if (account === null || (people[id]?.length ?? 0) <= 2) setLeaving(null);
      await reload();
    } catch (e) { setError(humanErrorOr(e, "Signing out did not work. Try again.")); } finally { setWorking(null); }
  };
  /** The one account of a service is signed out only after a yes: signing in again takes a while. */
  const [sure, setSure] = useState<string | null>(null);
  const disconnect = (id: string) => { if ((people[id] ?? []).length > 1) setLeaving({ id, asking: false }); else setSure(id); };

  if (!canSignIn) return <p className="k-says" role="status">Getting ready to sign in… one moment.</p>;
  if (signIn.phase === "waiting") return (
    <section className="k-stack" data-testid="account">
      <div className="k-stack" data-testid="signin-waiting">
        <p role="status">{waitingLine(signIn)}</p>
        {pasteVisible(signIn, pasteOpen) && (
          <form className="set-new" onSubmit={(e) => { e.preventDefault(); const sent = code.trim(); setCode(""); void accountPaste(sent).catch((x) => setError(String(x))); }}>
            <Field labelHidden label={signIn.keyTitle ?? "Code or address"} type={keyBoxType(signIn)} autoComplete="new-password" spellCheck={false} placeholder={signIn.keyTitle ?? "Paste the code or the whole address"} value={code} onChange={setCode} />
            <Button type="submit" disabled={code.trim() === ""}>Continue</Button>
          </form>
        )}
        <div className="provider-line"><Button onClick={() => void accountCancel().catch((e) => setError(String(e)))}>Cancel</Button>{pasteLinkVisible(signIn, pasteOpen) && <Button quiet onClick={() => setPasteOpen(true)}>Trouble? Paste the code instead</Button>}</div>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </section>
  );
  const { popular, more, key } = visibleCards(cards ?? [], dev);
  const row = (c: AccountCard) => {
    const action = cardAction(c.connected, working !== null), title = c.title.replace(/^Sign in with /, "");
    const accounts = people[c.id] ?? [], outside = c.connected && c.group !== "developer" && accounts.length === 0;
    return (
      <div key={c.id} className="provider">
        <div className="provider-line" data-testid={`card-${c.id}`}>
          <span>{title}</span>
          {accounts.length > 0 && leaving?.id !== c.id && <Button quiet disabled={working !== null} onClick={() => void start(c.id)}>Add another account</Button>}
          {!outside && leaving?.id !== c.id && sure !== c.id && <Button aria-label={`${action.button} ${title}`} disabled={action.disabled} onClick={() => (c.connected ? disconnect(c.id) : void start(c.id))}>{action.button}</Button>}
        </div>
        {risk === c.id && <Asks role="alert" answers={<>
          <Button main onClick={() => void signinAgree(c.id, RISK_VERSION).then(() => { setRisk(null); return start(c.id); }, (e) => setError(humanErrorOr(e, "That could not be kept. Try again.")))}>Sign in with my plan</Button>
          <Button onClick={() => { setRisk(null); setOpened("Other providers (sign in with a key)"); }}>Use an API key</Button>
          <Button quiet onClick={() => setRisk(null)}>Not now</Button></>}><p>{RISK_WORDS}</p></Asks>}
        {terms && (accounts.length > 0 || c.connected) && <div className="provider-line"><span>Use {title}</span><Switch label={`Use ${title}`} on={!terms.off.includes(c.id)} onChange={(on) => void use(c.id, on)} /></div>}
        {terms?.off.includes(c.id) && <p className="k-says" role="status">Switched off from the next message on: no message is sent to it, and a chat that was already open has to be started again. The sign-in is kept.</p>}
        {sure === c.id && <AskFirst started label={action.button} question={`Sign out of ${title}? You will need to sign in again.`} yes="Sign out" no="Stay signed in" onNo={() => setSure(null)} onYes={() => { setSure(null); void signOut(c.id, accounts[0]?.id ?? null); }} />}
        {outside && <p className="k-says">Uses a key set on this computer, outside this app. Remove it where it was set, then open the app again.</p>}
        {leaving?.id === c.id && <SignOut title={title} accounts={accounts} asking={leaving.asking} busy={working !== null} onOne={(a) => void signOut(c.id, a)} onAskAll={(asking) => setLeaving({ id: c.id, asking })} onAll={() => void signOut(c.id, null)} onClose={() => setLeaving(null)} />}
        {accounts.length > 0 && leaving?.id !== c.id && <Accounts card={c.id} title={title} accounts={accounts} kept={kept[providerOf(c.id)] ?? null} modelProvider={modelProvider} left={left} busy={working !== null} onChanged={() => { dismissSignIn(); return reload(); /* "Connected as …" spoke of the account before */ }} onReload={ask} />}
      </div>
    );
  };
  // Whoever is signed in stands first and open; the other ways to sign in are behind one line each.
  const mine = [...popular, ...key, ...more].filter((c) => (people[c.id]?.length ?? 0) > 0);
  const rest = (list: AccountCard[]) => list.filter((c) => !mine.includes(c));
  const part = (name: string, list: AccountCard[], note?: string, says?: string) => rest(list).length > 0 && <Fold title={name} note={note} open={opened === name} onToggle={() => setOpened(opened === name ? null : name)}>{says && <p className="k-says">{says}</p>}<div className="providers">{rest(list).map(row)}</div></Fold>;
  const inUse = rest(key).filter((c) => c.connected).length;
  return (
    <section className="k-stack" data-testid="account">
      {mine.length === 0
        ? <p className="k-lead">Sign in once. The sign-in is kept in LiOS-Surf's own private folder, and the right model is chosen for you.</p>
        : <AccountsHead left={left} onAsk={ask} />}
      {signIn.phase === "connected" && <p role="status" data-testid="signin-done">{withoutNames(connectedLine(signIn), hidden)}{modelLine(signIn) ? `. ${modelLine(signIn)}.` : ""}</p>}
      {signIn.phase === "cancelled" && <p role="status">Sign-in cancelled.</p>}
      {signIn.phase === "noModel" && <Notice kind="warning" data-testid="signin-nomodel" actions={<><Button quiet onClick={onModels}>Choose a model</Button>{last && <Button quiet onClick={() => void start(last)}>{ux.tryAgain}</Button>}</>}>{signIn.message}</Notice>}
      {(error || signIn.phase === "failed") && <Notice kind="error" actions={last && <Button quiet onClick={() => void start(last)}>{ux.tryAgain}</Button>}>{withoutNames(error ?? (signIn.phase === "failed" ? signIn.message : ""), hidden)}</Notice>}
      {cards === null && error && <div className="k-actions" data-added=""><Button dense onClick={() => { setError(null); void reload().catch((e) => setError(String(e))); }}>Try again</Button></div>}
      {cards === null && !error && <State kind="loading" title="Reading your accounts…" rows={3} />}
      {keptUnread && <Notice kind="warning">{withoutNames(keptUnread, hidden)}</Notice>}
      <div className="providers">{mine.map(row)}{mine.length === 0 && rest(popular).map(row)}</div>
      {mine.length > 0 && part("Sign in to another provider", popular)}
      {part("Other providers (sign in with a key)", key, inUse > 0 ? `${inUse} in use` : undefined, "Your key is typed into a hidden box here and kept only in this app's private sign-in store.")}
      {part("More ways to sign in", more)}
    </section>
  );
}

/** The server an address leads to; "" while it is not written to its end. */
const serverOf = (address: string) => (URL.canParse(address) ? new URL(address).origin : "");

export function Endpoint({ whileClosed, onSaved, onCancel }: { whileClosed: (change: () => Promise<void>) => Promise<void>; onSaved: () => void; onCancel: () => void }) {
  const [form, setForm] = useState<EndpointSettings>({ baseUrl: "", modelId: "", displayName: "" });
  const [key, setKey] = useState("");
  const [saved, setSaved] = useState<"none" | "here" | "elsewhere">("none"); // the key in the password store belongs to one server
  const [savedFor, setSavedFor] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void getSettings().then((s) => {
      if (s.endpoint) { setForm(s.endpoint); setSavedFor(serverOf(s.endpoint.baseUrl)); }
      setSaved(s.hasKey ? "here" : s.keyForAnother ? "elsewhere" : "none");
    }, (e) => setError(String(e)));
  }, []);

  const set = (field: keyof EndpointSettings) => (value: string) => setForm((f) => ({ ...f, [field]: value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await whileClosed(() => saveSettings({ ...form, displayName: form.displayName || form.modelId }, key || null));
      setKey("");
      onSaved();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <form className="settings k-stack" onSubmit={(e) => void submit(e)} data-testid="settings">
      <Field label="Endpoint URL" value={form.baseUrl} onChange={set("baseUrl")} placeholder="https://api.example.com/v1" required />
      <Field label="Model id" value={form.modelId} onChange={set("modelId")} placeholder="model name as the provider spells it" required />
      <Field label="Display name" value={form.displayName} onChange={set("displayName")} placeholder="optional" />
      <Notice kind="warning"><p id="key-warning" data-testid="key-warning">{ux.keyWarning}</p></Notice>
      <Field type="password" label={saved === "here" && [savedFor, ""].includes(serverOf(form.baseUrl)) ? "API key (saved; leave empty to keep it)" : saved !== "none" ? ux.keyForAnother : "API key"} aria-describedby="key-warning" value={key} onChange={setKey} autoComplete="off" />
      <p className="k-says">The key is kept in your operating system's secure storage, never in a file, and is not shown again.
        Plain http:// is accepted only for this computer.</p>
      <p className="k-says">{ux.keysInModelsFile}</p>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="k-actions">
        <Button type="submit" ink>Save and start</Button>
        {saved !== "none" && <Button onClick={() => void clearApiKey().then(() => setSaved("none"), (e) => setError(String(e)))}>Remove saved key</Button>}
        <Button quiet onClick={onCancel}>Close</Button>
      </div>
    </form>
  );
}

const PAUSE = "Pause the AI";
/** Notices of the computer (F06): the switch, and once the system refused them, that the icon's sign is what is left. */
function NoticeRow() {
  const [on, setOn] = useState(noticesOn), [named, setNamed] = useState(noticesNamed), [state, setState] = useState<NoticeState | null>(null);
  useEffect(() => { void noticeState().then(setState, quiet("the switch says what it can")); }, []);
  const says = on && state === "refused" ? "Your computer does not let LiOS show notices. The sign on the icon still tells you; you can allow notices in the computer's settings."
    : on && state === "cannot" ? "This copy of LiOS cannot show notices on this computer. The sign on the icon still tells you."
    : "When LiOS is not in front: a chat needs you, is finished or failed. No words of a message or a file are shown.";
  return <>
    <Row title="Notices" says={says}><Switch label="Notices" on={on} onChange={(to) => { setNoticesOn(to); setOn(to); }} /></Row>
    {on && <Row title="Show the chat's name" says={named ? "A notice says which chat." : "A notice says only that a chat needs you, is finished or failed."}><Switch label="Show the chat's name" on={named} onChange={(to) => { setNoticesNamed(to); setNamed(to); }} /></Row>}
  </>;
}
function YourNameRow() {
  // What is being typed is shown as typed: the kept name has no spaces at its ends.
  const { name } = useYourName(), [typed, setTyped] = useState<string | null>(null);
  return <Row title="Your name" says="Said in the greeting. It stays on this computer; empty says none."><Field label="Your name" labelHidden value={typed ?? name} maxLength={40} onChange={(v) => { setTyped(v); setYourName(v); }} onBlur={() => setTyped(null)} /></Row>;
}

/** How the window looks: kept on this computer, and there at once. */
export function Look() {
  const [, again] = useState(0);
  const hidden = useNamesHidden(), offers = useSuggests(), nextOn = useNextSuggests();
  const look = <T,>(set: (v: T) => void) => (v: T) => { set(v); again((n) => n + 1); };
  return <Card title="How it looks">
    {newLook() && <YourNameRow />}
    {newLook() && <Row title="News from Limuria" says="Short cards on Home about what the app can do. They come with the app; nothing is fetched."><Switch label="News from Limuria" on={newsOn()} onChange={look(setNewsOn)} /></Row>}
    <div data-added=""><Row title="Text size"><Select label="Text size" value={getTextSize()} choices={[{ id: "small", label: "Small", detail: "More fits on the screen." }, { id: "normal", label: "Normal" }, { id: "large", label: "Large", detail: "Easier to read." }]} onChange={look((id: string) => setTextSize(id as TextSize))} /></Row></div>
    <NoticeRow />
    <Row title="Show the work" says="What the AI thinks and does, as it does it."><Select label="Show the work" value={showsAll() ? "all" : "short"} choices={[{ id: "all", label: "Everything", detail: "Thoughts, commands and results stay open." }, { id: "short", label: "Short", detail: "One line each. Press it to open." }]} onChange={look((id: string) => setShowsAll(id === "all"))} /></Row>
    <Row title="Letters"><Select label="Letters" value={getLetters()} choices={[...(newLook() ? [{ id: "look", label: "Surf", detail: "The letter of this look." }] : []), { id: "terminal", label: "Typewriter", detail: "One letter for everything, as in a terminal." }, { id: "plain", label: "Plain", detail: "The letters of your computer." }, { id: "book", label: "Book", detail: "Answers in book letters." }]} onChange={look((id: string) => setLetters(id as Letters))} /></Row>
    <Row title="Colours of words"><Select label="Colours of words" value={getWords()} choices={[{ id: "mix", label: "Mix", detail: "Mint, cream, violet and sky." }, { id: "ember", label: "Ember", detail: "Warm cream and apricot." }, { id: "mint", label: "Mint", detail: "All in green." }, { id: "violet", label: "Violet", detail: "Violet with lime." }]} onChange={look((id: string) => setWords(id as Words))} /></Row>
    <Row title="Space between lines"><Select label="Space between lines" value={getDensity()} choices={[{ id: "calm", label: "Calm" }, { id: "balanced", label: "Balanced" }, { id: "compact", label: "Compact", detail: "For a mouse. Too small to touch." }]} onChange={look((id: string) => setDensity(id as Density))} /></Row>
    <Row title="More contrast" says="It is also on when your computer asks for it."><Switch label="More contrast" on={getMoreContrast()} onChange={look(setMoreContrast)} /></Row>
    <Row title="Nothing see-through" says="Glass gets a solid ground."><Switch label="Nothing see-through" on={getSolid()} onChange={look(setSolid)} /></Row>
    <div data-added="">
      <Row title="Movement" says="When your computer asks for less movement or saves its battery, it is Calm."><Select label="Movement" value={getMotion()} choices={[{ id: "full", label: "Full" }, { id: "calm", label: "Calm", detail: "The land is dim and stands still. What comes only fades in." }, { id: "off", label: "Off", detail: "Nothing moves. Everything is there at once." }]} onChange={look((id: string) => setMotion(id as Motion))} /></Row>
      <Row title="Suggest words" says="While you write, in grey, from your own words, learnt from what you send. Tab adds them, Escape puts them away. Nothing leaves this computer."><Switch label="Suggest words" on={offers} onChange={setSuggests} /></Row>
      <LearntRow />
      <Row title="Suggest the next message" says="After an answer, in grey in the empty box. Tab puts it in; it is never sent by itself. Each one is one more request to your AI."><Switch label="Suggest the next message" on={nextOn} onChange={setNextSuggests} /></Row>
      <Row title="Hide names and amounts" says="For when others see your screen: your account names and email addresses, and what was spent. The text of your chats and files stays as it is."><Switch label="Hide names and amounts" on={hidden} onChange={setNamesHidden} /></Row>
    </div>
  </Card>;
}

/** How much the AI may do on its own, the pause switch, and how the window looks. Applies to the very next request. */
export function Control({ looks = true }: { /** Also how the window looks. */ looks?: boolean }) {
  const { paused, level, permission, put } = useControl();
  const may = mayNow(level, permission);
  const choose = (v: May) => { const was = { level, permission }; put(mayAfter(v, permission)); keep(setMay(v, permission), () => put(was)); };
  const [problem, setProblem] = useState<string>();
  const keep = (what: Promise<unknown>, back: () => void) => { setProblem(undefined); what.then(() => window.dispatchEvent(new Event("lios-control-changed")), () => { back(); setProblem("It could not be saved. Nothing was changed."); }); };
  return (<>
    <Card title="What the AI may do">
      <Row title="Changes" says="What the AI may change in your files. Holds from the next message on, in every chat." error={problem ?? (level === null ? ux.levelUnknown : undefined)}><Select label="What the AI may change" value={may ?? null} placeholder={level === null ? "Not known" : "Ask me first"} choices={[{ id: "ask", label: "Ask me first", detail: `Before every change. ${ux.askFirstChats}` }, { id: "auto", label: "Act on its own", detail: `It tells me what changed. ${ux.actsOnItsOwn}` }, { id: "talk", label: "Only talk", detail: "It reads and answers, every change is refused" }]} onChange={(id) => choose(id as May)} /></Row>
      <Row title={PAUSE} says="It can read and answer, but nothing is changed." error={paused === null ? ux.pausedUnknown : undefined}><Switch label={PAUSE} on={paused === true} onChange={(on) => { put({ paused: on }); keep(setAiPaused(on), () => put({ paused: !on })); }} /></Row>
    </Card>
    {!looks && newLook() && <dl className="sp-more may-says">{Object.entries(MAY_SAYS).map(([name, says]) => <div key={name}><dt>{name}</dt><dd>{says}</dd></div>)}</dl>}
    {looks && <Look />}
  </>);
}

/** Settings > Chat: every step shows in full and the AI's thinking is always shown (secrets hidden), so there is nothing to switch;
 *  only a company administrator can turn the thinking off, and then the page says so. */
export function ChatSettings({ projectId }: { projectId: string | null }) {
  const [view, setView] = useState<ChatControlsView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { if (projectId) void getChatControls(projectId).then(setView, (e) => setProblem(String(e))); }, [projectId]);
  if (!projectId) return null;
  return (<>
    <ChatSettingsView view={view} />
    {problem && <Notice kind="error">{problem}</Notice>}
  </>);
}

export function ChatSettingsView({ view }: { view: ChatControlsView | null }) {
  const words = view ? chatControlsWords(view) : null;
  return (
    <section className={words?.thinking || words?.problem ? "chat-settings" : "chat-settings sp-more"} data-testid="chat-settings"><h3>What you see of the work</h3>
      <p className="k-lead">Each step shows in full as it runs, and the AI's thinking as it works, with secrets hidden. Some models keep their thinking to themselves: then you see what they say and why they take each step.</p>
      {words?.thinking && <p className="k-says" role="status">{words.thinking}</p>}
      {words?.problem && <Notice kind="warning">{words.problem}</Notice>}
    </section>
  );
}
