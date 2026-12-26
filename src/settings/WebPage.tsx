import { useCallback, useEffect, useRef, useState } from "react";
import { useAskAgain } from "../askAgain";
import { type AccountCard, accountCancel, accountCards, accountList, accountLogin, accountLogout, accountPaste } from "../ipc";
import { Button, Field, Fold, Notice, Row, Switch } from "../kit/parts";
import { Asks } from "../pageParts";
import { initSignIn, useSignIn } from "../signin";
import { type Own, OrderedTicks, OwnPage, Wrong, useOwn, wrongAt } from "./shared";
import { HIDDEN, stepped, ticked } from "./settingsLogic";
import { KEYED, OFFERED, orderShown, reorder, searchName, searchText, secondsOf, webAddress } from "./webLogic";

const ORDER = "order", ADDRESS = "searxng.endpoint", WAIT = "providers.webSearchTimeoutSeconds";
const words = (e: unknown) => String(e).replace(/^Error: /, "");

/** Which of the four services have a key, and whether it came from outside this app (then it can only be taken away there). */
function useKeys() {
  const [cards, setCards] = useState<(AccountCard & { outside: boolean })[] | null>(null), [unread, setUnread] = useState<string | null>(null);
  const read = useCallback(async () => {
    try {
      const mine = (await accountCards()).filter((c) => KEYED.includes(c.id));
      setCards(await Promise.all(mine.map(async (c) => ({ ...c, outside: c.connected && (await accountList(c.id)).length === 0 }))));
      setUnread(null);
    } catch (e) { setUnread(words(e)); }
  }, []);
  const again = useAskAgain();
  useEffect(() => { void read(); }, [read, again]);
  return { cards, unread, read };
}

/** The keys of the four services. A key is typed into a hidden box and goes straight to the engine's store of sign-ins; it is never read back and is in no setting. */
function Keys({ cards, unread, read }: ReturnType<typeof useKeys>) {
  const signIn = useSignIn(), [mine, setMine] = useState<string | null>(null), [typed, setTyped] = useState(""), [removing, setRemoving] = useState<string | null>(null), [busy, setBusy] = useState<string | null>(null);
  const [wrong, setWrong] = useState<{ id: string; text: string } | null>(null), box = useRef<HTMLDivElement>(null);
  useEffect(() => { void initSignIn(); }, []);
  const asks = signIn.phase === "waiting" ? signIn : null, ready = mine !== null && asks !== null && asks.keyTitle !== null;
  useEffect(() => { if (ready) box.current?.querySelector<HTMLElement>("input[type=password]")?.focus(); }, [ready]);
  const does = async (id: string, what: () => Promise<void>) => { setWrong(null); setBusy(id); try { await what(); } catch (e) { setWrong({ id, text: words(e) }); } finally { setBusy(null); await read(); } };
  const add = (id: string) => { setMine(id); setTyped(""); void does(id, () => accountLogin(id)).finally(() => { setMine(null); setTyped(""); }); };
  const send = (id: string) => { const key = typed.trim(); if (key === "") return; setTyped(""); accountPaste(key).catch((e) => setWrong({ id, text: words(e) })); };
  const cancel = () => { setTyped(""); void accountCancel().catch((e) => setWrong({ id: mine ?? "", text: words(e) })); };
  if (cards === null) return unread ? <Notice kind="warning" actions={<Button dense onClick={() => void read()}>Try again</Button>}>Which keys are saved could not be read. {unread}</Notice> : <p className="k-says" role="status">Reading which keys are saved…</p>;
  return (
    <div ref={box} className="k-stack">
      {asks && mine === null && <Notice actions={<Button dense quiet onClick={cancel}>Cancel it</Button>}>A sign-in to {asks.providerName} is still waiting. A key can be added after it.</Notice>}
      {KEYED.map((id) => {
        const card = cards.find((c) => c.id === id), name = searchName(id); if (!card) return null;
        return (
          <div key={id} className="k-stack">
            <Row title={name} says={card.outside ? "Its key was set on this computer, outside this app. Remove it where it was set." : undefined} error={wrong?.id === id ? wrong.text : undefined}>
              {card.connected ? <><span>{HIDDEN}</span>{!card.outside && <Button dense quiet aria-label={`Remove the key of ${name}`} disabled={busy !== null} onClick={() => setRemoving(id)}>Remove</Button>}</>
                : mine === id ? <Button dense quiet aria-label={`Cancel the key of ${name}`} onClick={cancel}>Cancel</Button> : <Button dense aria-label={`Add a key for ${name}`} disabled={busy !== null || asks !== null} onClick={() => add(id)}>Add a key</Button>}
            </Row>
            {mine === id && (ready
              ? <form className="set-new" onSubmit={(e) => { e.preventDefault(); send(id); }}><Field labelHidden type="password" label={`Key for ${name}`} placeholder={`Key for ${name}`} autoComplete="new-password" spellCheck={false} value={typed} onChange={setTyped} /><Button type="submit" disabled={typed.trim() === ""}>Save the key</Button></form>
              : <p className="k-says" role="status">One moment…</p>)}
            {removing === id && <Asks label={`Remove the key of ${name}`} answers={<><Button dense danger onClick={() => { setRemoving(null); void does(id, () => accountLogout(id, null)); }}>Remove it</Button><Button dense quiet onClick={() => setRemoving(null)}>Keep it</Button></>}>The key cannot be shown or brought back. You would have to type it again.</Asks>}
          </div>
        );
      })}
    </div>
  );
}

/** One line that is typed and saved when it is left. */
function Typed({ own, at, title, shown, make, wrong, numeric }: { own: Own; at: string; title: string; shown: string; make: (typed: string) => unknown; wrong: string; numeric?: boolean }) {
  const [typed, setTyped] = useState<string | null>(null);
  const leave = () => { if (typed === null) return; const next = make(typed); setTyped(null); if (next === undefined) own.fail(at, wrong); else if (typed.trim() !== shown) own.change(at, at, () => next); };
  return <Field label={title} error={wrongAt(own, at)} spellCheck={false} inputMode={numeric ? "numeric" : "url"} value={typed ?? shown} onChange={setTyped} onBlur={leave} onKeyDown={(e) => { if (e.key === "Enter") leave(); }} />;
}

/** Whether the AI looks on the web, where, and with which keys. */
export function WebPage() {
  const own = useOwn(), keys = useKeys();
  return (
    <OwnPage own={own} name="web-page" when="Searching on or off holds from the next chat, the rest at once." lead="Whether the AI looks on the web, and which services it asks.">
      {(now) => {
        const value = (key: string) => now[key] ?? own.defs[key]?.default, on = (key: string) => value(key) === true;
        const flip = (key: string, title: string, says?: string) => <Row title={title} says={says} error={wrongAt(own, key)}><Switch label={title} on={on(key)} onChange={(to) => own.change(key, key, () => to)} /></Row>;
        const address = typeof now[ADDRESS] === "string" ? (now[ADDRESS] as string) : "", order = orderShown(now);
        const saved = keys.cards?.filter((c) => c.connected).map((c) => c.id) ?? null;
        const text = (item: unknown) => searchText(item, { keys: saved, address: address !== "", free: on("providers.webKeyless"), exa: on("exa.enabled") });
        const change = (make: (list: unknown[]) => unknown[]) => own.changeAll(ORDER, (all) => reorder(all, make));
        const list = { text, onTick: (id: string, to: boolean) => change((l) => ticked(l, null, id, to, 1)), onMove: (x: unknown, by: -1 | 1) => change((l) => stepped(l, null, x, by)) }, more = OFFERED.filter((id) => !order.includes(id));
        return <>
          {flip("web_search.enabled", "Search the web")}
          {flip("fetch.enabled", "Read web pages", "The AI opens an address you or it names.")}
          <section>
            <h3>Services, asked from the first to the last</h3>
            <p className="k-says">When one does not answer, the next is asked. What the AI searches for goes to the service that is asked.</p>
            <OrderedTicks label="Search services in order" items={order} more={[]} {...list} />
            <Wrong own={own} at={ORDER} />
            {more.length > 0 && <Fold title="More services" note={String(more.length)}><OrderedTicks label="More search services" items={[]} more={more} {...list} /></Fold>}
            {flip("providers.webKeyless", "Use services without a key of yours", "Off, only the AI's own search and services you set up are asked.")}
            {flip("providers.webSearchProviderChoice", "Let the AI choose the service", "It then picks one of the list for a search. If that one does not answer, no other is asked.")}
            <Typed own={own} at={WAIT} title="Seconds to wait for one service" numeric shown={String(value(WAIT) ?? "")} make={secondsOf} wrong="Write a number from 1 to 300." />
          </section>
          <section>
            <h3>Keys</h3>
            <p className="k-says">No key is needed. Without one, Parallel and Exa answer too, and the AI's own search uses the account you are signed in to. Tavily and Kagi need a key.</p>
            <Keys {...keys} />
          </section>
          <section>
            <h3>Your own SearXNG</h3>
            <p className="k-says">A server that wants a password cannot be used here yet.</p>
            <Typed own={own} at={ADDRESS} title="Its address" shown={address} make={webAddress} wrong="Write an address that begins with https:// or http://, without a name or password in it." />
          </section>
        </>;
      }}
    </OwnPage>
  );
}
