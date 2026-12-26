import { newLook } from "../newlook/look";
import { tell } from "../failed";
import { useEffect, useState } from "react";
import { ChatTools, type ChatToolsProps } from "./ChatTools";
import { GitScreen } from "../Git";
import { Icon } from "../icons";
import { History } from "../History";
import { LibraryScreen } from "../Library";
import { Markdown } from "../Markdown";
import { openLink } from "../ipc";
import { ModelChoice } from "../ModelChoice";
import { ModelsPage } from "../ModelsPage";
import { ModulesScreen } from "../Modules";
import { ServersScreen } from "../Servers";
import { UsagePage } from "../UsagePage";
import { Account, Endpoint } from "../Settings";
import { SkillsScreen } from "../Skills";
import { needsEngineForAccount } from "../composerLogic";
import { State, Tabs, Notice } from "../kit/parts";
import { onConnected } from "../signin";
import { BringChats } from "../BringChats";
import { BringSettings } from "../BringSettings";
import { OwnHelpers } from "../OwnHelpers";
import { Memory } from "../Memory";
import { Modes } from "../Modes";
import type { PageId } from "./stageNav";

export const PAGE_TITLE: Record<PageId, string> = { settings: "Settings", account: "Account and model", endpoint: "Your own endpoint and key", suites: "Suites", library: "Library", skills: "Skills & extensions", servers: "Tool servers", git: "Git", get history() { return newLook() ? "Earlier versions" : "History"; }, usage: "Usage", modes: "Modes", memory: "What LiOS remembers", bring: "Bring over from other programs", ownhelpers: "Your own helpers", tools: "More", beside: "From the chat" };

export const ACCOUNT_PARTS = ["Accounts", "Models", "When one can't answer"] as const;
type AccountPart = (typeof ACCOUNT_PARTS)[number];
const ACCOUNT_TABS = ACCOUNT_PARTS.map((id: AccountPart) => ({ id, label: id }));

/** Everything the pages ask of the app. One bag, so a page added later changes one line here and one in `PAGE_TITLE`. */
export interface PagesApi {
  /** The open folder's name. */ folder: string | null;
  projectId: string | null; sessionId: string | null; phase: string; working: boolean; filesVersion: number;
  onOpenChat: (id: string) => void; /** A chat was added to the folder. */ onChatsChanged: () => void;
  open: (page: PageId, part?: string) => void; close: () => void;
  /** Does what the search does with one of its entries; gives back why it cannot be done now. */ run: (entry: string) => string | undefined;
  onNeedEngine?: () => void; whileClosed: (change: () => Promise<void>) => Promise<void>; onChanged: () => void; onUseSkill: (name: string) => void;
  /** A table or code of the chat that is wider than the chat. */ beside: { title: string; markdown: string } | null;
  /** A message was sent before an AI was chosen and waits in its box. */ aiWaits?: boolean;
  tools: Omit<ChatToolsProps, "part" | "onPart">;
}

const isPart = (part?: string): part is AccountPart => (ACCOUNT_PARTS as readonly string[]).includes(part ?? "");

function AccountPage({ api, part }: { api: PagesApi; part?: string }) {
  const [tab, setTab] = useState<AccountPart>(isPart(part) ? part : "Accounts");
  useEffect(() => { if (isPart(part)) setTab(part); }, [part]);
  const ready = api.phase === "ready", canChange = ready || api.phase === "busy"; // at a limit in the middle of a piece of work these are what one needs
  // Connected: the page has done its job and closes by itself. The line in the chat offers to add another account.
  useEffect(() => onConnected(() => api.close()), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (needsEngineForAccount(true, ready, api.phase)) api.onNeedEngine?.(); }, [ready, api.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    {api.aiWaits && <Notice kind="warning">Your message goes out as soon as an AI is chosen.</Notice>}
    <Tabs label="Account and model" tabs={ACCOUNT_TABS} value={tab} onChange={setTab} />
    {tab === "Accounts" ? <div className="k-stack"><Account canSignIn={canChange} onModels={() => setTab("Models")} />{canChange && <ModelChoice onChanged={api.onChanged} />}
        <button type="button" className="k-fold-head" onClick={() => api.open("endpoint")}><Icon name="chevronRight" size={16} /><span>Use my own endpoint and key…</span></button></div>
      : canChange ? <ModelsPage key={tab} part={tab === "Models" ? "models" : "order"} onChanged={api.onChanged} /> : <State kind="loading" title="Getting ready…" />}
  </>;
}

const NoFolder = () => <State kind="empty" title="No folder is open" says="Choose a folder first, at the top of the list of chats." />;

export function StagePage({ page, part, api }: { page: PageId; part?: string; api: PagesApi }) {
  const { projectId } = api;
  switch (page) {
    case "settings": return null; // its parts are drawn by the panel itself
    case "account": return <AccountPage api={api} part={part} />;
    case "endpoint": return <Endpoint whileClosed={api.whileClosed} onSaved={api.close} onCancel={() => api.open("account")} />;
    case "suites": return <ModulesScreen key={part ?? ""} startWith={part === "connect" ? "connect" : undefined} />;
    case "library": return <LibraryScreen projectId={projectId} onOwnHelpers={() => api.open("ownhelpers")} />;
    case "skills": return <SkillsScreen projectId={projectId} onUse={api.onUseSkill} />;
    case "servers": return <ServersScreen projectId={projectId} />;
    case "git": return projectId ? <GitScreen projectId={projectId} working={api.working || api.phase === "busy"} /> : <NoFolder />;
    case "history": return projectId ? <History projectId={projectId} version={api.filesVersion} working={api.working} /> : <NoFolder />;
    case "usage": return <UsagePage part={part} onPart={(p) => api.open("usage", p)} onAccounts={() => api.open("account", "Accounts")} tick={api.tools.tick} view={api.tools.view} />;
    case "modes": return <Modes key={api.sessionId ?? ""} ready={api.phase === "ready"} working={api.phase === "busy" || api.working} onChanged={api.onChanged} />;
    case "memory": return <Memory projectId={api.projectId} />;
    case "bring": return <>
      {projectId ? <BringChats key={projectId} projectId={projectId} folder={api.folder ?? ""} onOpen={api.onOpenChat} onBrought={api.onChatsChanged} /> : <NoFolder />}
      <BringSettings onServers={() => api.open("servers")} />
    </>;
    case "ownhelpers": return <OwnHelpers onEach={() => api.open("settings", "helpers")} onBack={() => api.open("library")} />;
    case "beside": return api.beside ? <article className="doc"><Markdown text={api.beside.markdown} onLink={(url) => void openLink(url).catch(tell("The page could not be opened."))} /></article> : <State kind="empty" title="Nothing is open here" />;
    case "tools": return <ChatTools {...api.tools} part={part} onPart={(p) => api.open("tools", p)} />;
  }
}
