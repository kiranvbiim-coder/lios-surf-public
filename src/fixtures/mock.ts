export {};
// Development only (never in a release build): a stand-in for the Tauri backend so the real interface can be driven in a
// plain browser at http://127.0.0.1:1420/?mock. Tests emit engine events with window.__mock.emit(...).
type Handler = (args: Record<string, unknown>) => unknown;

const callbacks = new Map<number, (m: unknown) => void>();
let nextId = 1;
let channelId: number | null = null;
let seq = 0;
/** `&several=2`: so many chats can be at work at once; each has a channel of its own, `__mock.emitTo(run, event)` speaks for one. */
const open = new Map<number, { channel: number; seq: number; sessionId: string; /** When its first answer ended: only then the chat has a file. */ saved?: number }>();
const calls: { cmd: string; args: unknown }[] = [];

const projects = [
  { id: "p1", name: "alpha", path: "/tmp/alpha", shown: "/tmp/alpha", lastUsed: 1_797_000_000 },
  { id: "p2", name: "beta", path: "/Users/demo/Documents/beta", shown: "~/Documents/beta", lastUsed: 1_796_000_000 },
];
const sessions: Record<string, { id: string; title: string; modified: number; pinned?: boolean; last?: string }[]> = {
  p1: [{ id: "s1", title: "Summarise the files", modified: 1_797_000_000, last: "Three files read. The short version is on the right." }, { id: "s2", title: "Fix the report", modified: 1_796_900_000 }],
  p2: [{ id: "s3", title: "Plan the launch", modified: 1_796_000_000 }],
};

let mockTexts = [{ id: "user:AGENTS.md", on: true, locked: false, places: [{ path: "~/.agents/AGENTS.md", inside: false, given: true }] }, { id: "project:CLAUDE.md", on: true, locked: false, places: [{ path: "~/Projects/CLAUDE.md", inside: false, given: true }, { path: "~/Projects/acme/CLAUDE.md", inside: true, given: true }] }];
const ownSkillRows: { name: string; scope: string; description: string }[] = [{ name: "bond-pricing", scope: "user", description: "Use when pricing a bond from its coupon, maturity and yield." }];
const mcpRows: { name: string; scope: string; kind: string; detail: string; enabled: boolean }[] = [
  { name: "notes", scope: "user", kind: "program", detail: "npx -y notes-server", enabled: true },
  { name: "wiki", scope: "project", kind: "web", detail: "https://wiki.example.com/mcp", enabled: false },
  { name: "billing", scope: "user", kind: "program", detail: "billing-mcp --region eu", enabled: true },
  { name: "flaky", scope: "user", kind: "program", detail: "node server.js", enabled: true },
];

const state = {
  view: {
    model: { provider: "fixture", id: "m1", name: "Fixture model", contextWindow: 200000 },
    thinkingLevel: "medium", configuredThinkingLevel: "medium", thinkingLevels: ["off", "low", "medium", "high"],
    queuedMessages: { steering: [], followUp: [] }, todoPhases: [], contextUsage: { tokens: 1100, contextWindow: 200000, percent: 0.55 },
  } as Record<string, unknown>,
};

import catalog from "../../engineering/settings-catalog.json";
import { openTeam } from "../teampart/TeamSwitch";
import { teamMock } from "./teamMock";
const mockRelay = { enabled: false, registered: false };
const overrides: Record<string, unknown> = {};
const COMMAND_NAMES = ["remove_queued_message", "promote_queued_message", "abort_and_restore_queue", "abort_and_deliver_queue", "resume", "new_session", "clear_context", "get_state", "set_fast_mode", "set_slow_mode", "goal", "get_available_commands", "get_entries", "get_tree", "set_todos", "set_subagent_subscription", "get_subagents", "get_subagent_messages", "cancel_subagent", "steer_subagent", "live_start", "live_connect", "live_stop", "live_mute", "dictation_start", "dictation_stop", "set_model", "cycle_model", "get_available_models", "get_model_picker", "set_thinking_level", "cycle_thinking_level", "get_available_thinking_levels", "set_steering_mode", "set_follow_up_mode", "set_interrupt_mode", "compact", "set_auto_compaction", "set_cache_warming", "set_auto_retry", "abort_retry", "bash", "abort_bash", "get_session_stats", "export_html", "switch_session", "branch", "fork", "navigate_tree", "abort_branch_summary", "set_label", "get_branch_messages", "get_last_assistant_text", "set_session_name", "handoff", "get_messages", "get_messages_page", "get_login_providers", "get_logout_accounts", "logout", "predict_word", "predict_word_feedback", "btw", "btw_cancel", "get_btw_history"];
let termChannel: number | null = null;
const mockFlags = { noAi: false, boardFile: null as string | null, boardGone: false, team: false, paused: false, financeAdded: false, companies: [] as Record<string, unknown>[] };
const mcpKeyState: Record<string, { id: string; set: boolean }[]> = { billing: [{ id: "BILLING_API_KEY", set: false }] };
/** A chat asked the same thing two ways: the second is where it stands. */
const said = (id: string, parentId: string | null, role: string, content: unknown, rest = {}) => ({ id, parentId, type: "message", timestamp: `2026-01-01T00:00:${id.padStart(2, "0")}Z`, message: { role, content, ...rest } });
const MOCK_ENTRIES = { leafId: "9", entries: [
  said("1", null, "user", "Read the notes and tell me what is in them"), said("2", "1", "assistant", [{ type: "toolCall", id: "c1", name: "read", arguments: { path: "notes.txt" } }], { stopReason: "toolUse" }), said("3", "2", "toolResult", "", { toolCallId: "c1", toolName: "read" }),
  said("4", "3", "assistant", [{ type: "text", text: "The notes list **three** figures: price, yield and duration." }], { stopReason: "stop" }), said("5", "4", "user", "Make a table of them"), said("6", "5", "assistant", [{ type: "text", text: "Here is a table." }], { stopReason: "stop" }),
  said("7", "4", "user", "Make a chart of them"), said("8", "7", "assistant", [{ type: "text", text: "Here is a chart." }], { stopReason: "stop" }), { id: "9", parentId: "8", type: "label", timestamp: "2026-01-01T00:00:09Z", targetId: "4", label: "good start" },
] as { id: string; type: string; message?: unknown }[] };
/** How the window is opened: `&last=s2` reopens that chat, `&slow=1500` is how long every start takes, `&long=40` puts so many earlier questions in it, `&gone=s2` is a
 *  chat whose file and engine both fail. */
/** The number of the last start; the host refuses what names another. */
let run = 0;
/** What it refused. */
const refused: string[] = [];
const boot = new URLSearchParams(location.search);
const slow = Number(boot.get("slow") ?? 0);
/** `&first=folder|ai`: the window as at a first start, with no folder yet or no AI signed in. */
if (boot.get("first") === "folder") projects.length = 0;
if (boot.get("first") === "ai") mockFlags.noAi = true;
const earlier = Array.from({ length: Number(boot.get("long") ?? 0) }, (_, n) => [{ role: "user", text: `What does position ${n + 1} contribute?` }, { role: "assistant", text: `Position ${n + 1} contributes **${(0.12 + n / 90).toFixed(2)}** to duration.\n\n| Measure | Value |\n|---|---|\n| Price | ${(98.4 + n / 7).toFixed(2)} |\n| Yield | ${(4.1 + n / 50).toFixed(2)} % |` }]).flat();
const savedLines = (id: string): unknown[] => id === "s2" ? [
    ...earlier,
    { role: "user", text: "Fix the totals in the quarterly report" }, { role: "assistant", text: "I will check the sheet first." },
    { role: "tool", text: "bash", toolId: "r1", view: { args: { command: "python3 check_totals.py report.csv" }, result: { content: [{ type: "text", text: "row 14: 1,204 should be 1,240" }], details: { wallTimeMs: 210 }, isError: false } } },
    { role: "assistant", text: "Row 14 had two digits swapped: **1,204** should be **1,240**. The report is corrected.", took: { elapsedMs: 8200, input: 4100, output: 220, cost: 0.02 } },
] : id === "s1" ? [{ role: "user", text: "Summarise the files" }, { role: "assistant", text: "Two files: a report and its notes." }] : [];

const mockWatch = { key: false, companies: [] as { ticker: string; readAt: number | null; bars: [number, number][]; news: object[]; problem: string | null }[] };
const mockBoards = new Map<string, string[]>();
const MOCK_SHEET = `Name,Due date,Amount,Status,Balance
Meera Traders,2026-12-10,"42,500",Unpaid,"11,80,000"
Sagar Stores,2026-11-02,"1,20,000",Unpaid,"12,15,000"
Nila Foods,2026-12-18,"88,000",Paid,"12,48,300"
Total,,"2,50,500",,
`;
let mayMode = "project";
let beforeTalk = "project";
const mockTerms: { agreed: Record<string, { at: number; words: number }>; off: string[] } = { agreed: {}, off: [] };
const handlers: Record<string, Handler> = {
  saves_battery: () => false,
  terminal_open: (a) => { termChannel = Number((a as { onData: { id: number } }).onData.id); setTimeout(() => callbacks.get(termChannel!)?.({ index: 0, message: { data: Array.from(new TextEncoder().encode("\x1b[1mOMP mock terminal\x1b[0m\r\nπ > ready\r\n")), exited: false } }), 50); return null; },
  terminal_write: () => null, terminal_resize: () => null, terminal_close: () => null,
  get_developer_access: () => ({ allowed: true, forbiddenByAdmin: false }),
  set_developer_mode: (a) => Boolean(a.on),
  last_close_failed: () => new URLSearchParams(location.search).has("crashed"), updates_set_up: () => new URLSearchParams(location.search).has("update"), check_update: () => (new URLSearchParams(location.search).has("update") ? "0.1.2500" : null), fetch_update: () => null, install_update: () => null,
  make_support_bundle: () => ({ fileName: "LiOS-Surf-support-2026-01-01.zip", folder: "Downloads" }),
  engine_command_names: () => COMMAND_NAMES,
  may_learn: () => true,
  example_folder: () => "/Users/me/Documents/LiOS-Surf examples/Bills",
  suggest_next: () => false,
  stop_tool: () => undefined,
  remove_tool: () => undefined,
  browser_is_here: () => true,
  engine_command: (a) => {
    if (a.name === "get_entries") return MOCK_ENTRIES;
    if (a.name === "navigate_tree") return { cancelled: false, editorText: (MOCK_ENTRIES.entries.find((e) => e.id === (a.params as { entryId: string }).entryId)?.message as { role: string; content: string } | undefined)?.role === "user" ? "Make a chart instead" : undefined };
    if (a.name === "goal") return { goal: null };
    if (a.name === "bash") return { output: "first\nsecond\n\u001b[31moops\u001b[0m\n", cancelled: false, truncated: false, exitCode: String((a.params as { command?: string }).command).includes("exit 3") ? 3 : 0 };
    return { ok: true, name: a.name, params: a.params };
  },
  list_panels: () => [],
  list_subagents: () => [{ id: "sa1" }],
  helper_chat: () => ({ from: 0, entries: [{ role: "user", text: "Count the lines in notes.txt" }], seen: 1 }), stop_helper: () => null, end_command: () => null, watch_command: () => null, stop_all_helpers: () => null,
  goal_op: () => null,
  task_list: () => true,
  memory_list: () => ({ more: false, memories: mockMemories }), change_memory: (a) => { const c = a.change as { id: string; was: string | null; text: string | null }, i = mockMemories.findIndex((m) => m.id === c.id); if (i < 0 || (c.was !== null && mockMemories[i].text !== c.was)) return false; if (c.text === null) mockMemories.splice(i, 1); else mockMemories[i] = { ...mockMemories[i], id: `${c.id}+`, text: c.text }; return true; },
  other_programs: () => ["claude", "codex", "terminal"], bring_chat: () => "brought-1", print_chat: () => null, git_programs: () => null, allow_git_programs: () => null, move_chat: (a) => ({ projectId: "p2", sessionId: a.sessionId }),
  other_chats: (a) => ({ more: false, chats: a.source === "codex" ? [] : [{ id: "c1", title: "Sort the invoices by month", folder: "notes", modified: Date.now() - 864e5 }, { id: "c2", title: "", folder: "plan", modified: Date.now() - 9 * 864e5 }] }),
  usage_days: () => [{ day: "2026-12-24", folder: "alpha", model: "gpt-5", provider: "openai-codex", signIn: 1, side: 2, calls: 12, input: 40200, output: 8100, cached: 210000, micro: 1_250_000, unpriced: 0 }, { day: "2026-12-23", folder: "alpha", model: "gpt-5-mini", provider: "openrouter", signIn: null, side: 0, calls: 30, input: 91000, output: 12000, cached: 0, micro: 0, unpriced: 30 }, { day: "2026-12-22", folder: "shop", model: "gpt-5", provider: "openai-codex", signIn: 1, side: 2, calls: 3, input: 9000, output: 700, cached: 12000, micro: 4000, unpriced: 0 }],
  memory_now: () => "plenty",
  // Surf board: boards in memory and one made-up sheet; `flags.boardFile` changes what the file says, `flags.boardGone` takes it away.
  board_list: () => [...mockBoards.values()].map((v) => v[0]),
  board_write: (a) => { const id = String(a.id), was = mockBoards.get(id) ?? []; if (was[0] !== a.text) mockBoards.set(id, [String(a.text), ...was]); },
  board_versions: (a) => (mockBoards.get(String(a.id)) ?? []).slice(1).map((_, i) => 1_798_200_000_000 - i * 60_000),
  board_version: (a) => (mockBoards.get(String(a.id)) ?? [])[1 + Math.round((1_798_200_000_000 - Number(a.at)) / 60_000)],
  board_remove: (a) => { mockBoards.delete(String(a.id)); },
  board_sheets: () => ["money.csv", "sales/year.csv"],
  board_found: () => [],
  model_answers: () => true,
  board_changed: () => 1_798_200_000_000,
  // Company watch: a key is any text of ten letters; a refresh gives a made-up year.
  watch_state: () => ({ hasKey: mockWatch.key, companies: mockWatch.companies }),
  watch_key: (a) => { mockWatch.key = a.key != null; if (!mockWatch.key) mockWatch.companies = mockWatch.companies.map((c) => ({ ticker: c.ticker, readAt: null, bars: [], news: [], problem: null })); return { hasKey: mockWatch.key, companies: mockWatch.companies }; },
  watch_add: (a) => { if (!mockWatch.companies.some((c) => c.ticker === a.name)) mockWatch.companies = [...mockWatch.companies, { ticker: String(a.name), readAt: null, bars: [], news: [], problem: null }]; return { hasKey: true, companies: mockWatch.companies }; },
  watch_remove: (a) => { mockWatch.companies = mockWatch.companies.filter((c) => c.ticker !== a.name); return { hasKey: true, companies: mockWatch.companies }; },
  watch_refresh: (a) => { mockWatch.companies = mockWatch.companies.map((c) => (c.ticker !== a.name ? c : { ...c, readAt: Date.now(), bars: Array.from({ length: 250 }, (_, i) => [Date.now() - (250 - i) * 86_400_000, 180 + 30 * Math.sin(i / 25) + i / 10] as [number, number]), news: [{ title: "Made-up headline for the preview", source: "Preview Times", at: "2026-12-24T12:00:00Z", url: "https://example.com/news" }] })); return { hasKey: true, companies: mockWatch.companies }; },
  board_web: () => new TextEncoder().encode("<html><body><table><tr><th>Item</th><th>Amount</th></tr><tr><td>Rent</td><td>1,200</td></tr><tr><td>Power</td><td>300</td></tr></table></body></html>").buffer,
  board_source: () => { if (mockFlags.boardGone) throw new Error("That file is no longer there."); return new TextEncoder().encode(mockFlags.boardFile ?? MOCK_SHEET).buffer; },
  setting_defs: () => Object.fromEntries(Object.entries(catalog.settings as Record<string, { default: unknown }>).map(([k, v]) => [k, v])),
  setting_overrides: () => ({ ...overrides }),
  ssh_hosts: () => ["build-box"],
  search_files: (a) => ["README.md", "report.txt", "src/main.ts"].filter((f) => f.toLowerCase().includes(String(a.query).toLowerCase())),
  search_inside: () => ({ found: [], all: true }),
  request_microphone: () => "granted",
  open_microphone_settings: () => null,
  git_status: () => ({ repo: true, branch: "main", changes: [{ path: "report.txt", kind: "M", staged: false, isNew: false, was: null }, { path: "notes.md", kind: "?", staged: false, isNew: true, was: null }, { path: "plan.md", kind: "M", staged: false, isNew: true, was: "draft.md" }, { path: "README.md", kind: "M", staged: true, isNew: false, was: null }], recent: ["a1b2c3d  First draft"] }),
  git_elsewhere: () => ({ remote: "origin", address: "https://github.com/example/notes.git", upstream: "origin/main", ahead: 2, behind: 1, branches: ["main", "letters"] }), git_look: () => null, git_get: () => null, git_send: () => null, git_branch: () => null,
  git_diff: (a) => (a.untracked ? "+new notes\n" : "@@ -1,2 +1,3 @@\n one\n-two\n+two changed\n+three\n"),
  git_stage: () => null, git_unstage: () => null, git_discard: () => null, git_commit: () => "d4e5f6a  Committed from the mock",
  browser_status: () => ({ enabled: mockRelay.enabled, registered: mockRelay.registered, extensionDir: mockRelay.registered ? "/demo/extension" : null, connected: mockRelay.registered && mockRelay.enabled, chromeFound: true, ours: true }),
  browser_connect: () => { mockRelay.enabled = true; mockRelay.registered = true; return { reused: false, message: "Registered in Chrome; Chrome was restarted." }; },
  browser_disconnect: () => { mockRelay.enabled = false; return null; },
  browser_hide_bar: () => "Restarted Chrome without the debugging bar.",
  change_setting: (a) => { if (a.value === null) delete overrides[String(a.key)]; else overrides[String(a.key)] = a.value; return null; },
  session_stats: () => ({ tokens: { input: 18420, output: 2310, cacheRead: 61200, cacheWrite: 4100, total: 86030, reasoning: 640 }, cost: 0.1843, premiumRequests: 3, userMessages: 4, assistantMessages: 7, toolCalls: 9, toolResults: 9, totalMessages: 29, contextUsage: { tokens: 1100, contextWindow: 200000, percent: 0.55 }, routedModels: { "gpt-5": 6, "gpt-5-mini": 1 }, tokensMissingCalls: 0 }),
  account_name: () => "Priya Sharma", set_permission_mode: (a) => { if (a.mode === "plan" && mayMode !== "plan") beforeTalk = mayMode; mayMode = String(a.mode); return null; }, end_talk: () => { mayMode = beforeTalk; return null; }, get_permission_mode: () => mayMode, set_fast_mode: (a) => { state.view = { ...state.view, fastModeEnabled: !!a.on } as typeof state.view; return null; }, set_slow_mode: (a) => { state.view = { ...state.view, slowModeEnabled: !!a.on } as typeof state.view; return a.on; }, compact_now: () => null,
  check_my_setup: () => [{ id: "model", ok: true, text: "Your AI answers." }, { id: "suites", ok: true, text: "No Suites are on. Add one in Suites when you need it." }, { id: "safety", ok: true, text: "LiOS-Surf's safety layer is in place." }, { id: "space", ok: false, text: "Your computer is almost out of space (0.4 GB free). Free some space so nothing is half-saved." }, { id: "folder", ok: true, text: "Your workspace folder is there." }],
  get_ai_paused: () => mockFlags.paused, set_ai_paused: (a) => { mockFlags.paused = Boolean(a.paused); return null; }, get_autonomy: () => "ask", get_autonomy_label: () => "Asking before changes", set_autonomy: () => null,
  connect_company: (a) => {
    if (!String(a.code).toLowerCase().includes("acme")) throw { kind: "other", text: "That connection code doesn't look right.", nextStep: "Copy it again from the message your admin sent, or ask them for a new one." };
    const c = { id: "ab12cd34", companyName: "Acme Ltd", connectionName: "Priya's LiOS-Surf", actsAs: "Priya", access: "Read and change records", canChange: true, expiresAt: "31 March 2027",
      items: [{ what: "Clients", can: "read and change", changesWaitForApproval: false }, { what: "Deals and quotes", can: "read and change", changesWaitForApproval: false }, { what: "Projects and tasks", can: "read", changesWaitForApproval: false }, { what: "Invoices", can: "read and change", changesWaitForApproval: true }],
      missing: "This Company is on an older version, so deliverables are not available to LiOS-Surf yet." };
    mockFlags.companies.push(c); return c;
  },
  list_company: () => mockFlags.companies, check_company: (a) => mockFlags.companies.find((c) => c.id === a.id),
  disconnect_company: (a) => { mockFlags.companies = mockFlags.companies.filter((c) => c.id !== a.id); return null; },
  get_usage_limit: () => ({ warnCents: null, stopCents: null, stopRequests: null, limitedByAdmin: false, canRaise: false, policyProblem: null }),
  set_usage_limit: (a) => ({ warnCents: a.warnCents === null ? null : Number(a.warnCents), stopCents: a.stopCents === null ? null : Number(a.stopCents), stopRequests: a.stopRequests === null ? null : Number(a.stopRequests), limitedByAdmin: false, canRaise: true, policyProblem: null }),
  raise_usage_limit: () => ({ warnCents: 100, stopCents: 600, limitedByAdmin: false, canRaise: true, policyProblem: null }),
  set_safety_limits: () => null,
  list_projects: () => projects,
  add_project: (a) => { const path = String(a.path); let found = projects.find((p) => p.path === path); if (!found) { found = { ...projects[0], id: `p-${projects.length + 1}`, name: path.split("/").pop() ?? path, path }; projects.push(found); } return found; },
  folder_settings: () => ({ lines: [], fingerprint: "", choice: null, changed: false, ask: false }),
  last_view: () => ({ projectId: "p1", sessionId: boot.get("last") }),
  list_project_sessions: (a) => [...(boot.has("several") && a.projectId === "p1" ? [...open.values()].filter((o) => o.sessionId.startsWith("live") && o.saved).sort((x, y) => y.saved! - x.saved!).map((o) => ({ id: o.sessionId, title: `Chat ${o.sessionId.slice(4)}`, modified: Math.floor(o.saved! / 1000), startedAt: "" })) : []), ...(sessions[String(a.projectId)] ?? [])],
  rename_session: (a) => { const s = Object.values(sessions).flat().find((x) => x.id === a.sessionId); if (s) s.title = String(a.title); },
  pin_session: (a) => { const s = Object.values(sessions).flat().find((x) => x.id === a.sessionId); if (s) s.pinned = Boolean(a.on); },
  delete_session: (a) => { for (const k of Object.keys(sessions)) sessions[k] = sessions[k].filter((x) => x.id !== a.sessionId); },
  mcp_servers: () => mcpRows,
  mcp_add: (a) => { mcpRows.push({ name: String(a.name), scope: String(a.scope), kind: String(a.kind), detail: String(a.what), enabled: true }); },
  mcp_set_enabled: (a) => { const r = mcpRows.find((x) => x.name === a.name && x.scope === a.scope); if (r) r.enabled = Boolean(a.on); },
  // Status and keys for the servers screen: the four states it shows. A key is only ever "saved or not".
  mcp_status: (a) => {
    const r = mcpRows.find((x) => x.name === a.name && x.scope === a.scope);
    const missing = (mcpKeyState[String(a.name)] ?? []).filter((k) => !k.set).map((k) => k.id);
    if (!r) return { name: a.name, state: "broken", tools: [], problem: "That server is not in the list.", missingKeys: [] };
    if (!r.enabled) return { name: a.name, state: "off", tools: [], problem: null, missingKeys: [] };
    if (r.kind === "web") return { name: a.name, state: "web", tools: [], problem: null, missingKeys: [] };
    if (missing.length) return { name: a.name, state: "needs-keys", tools: [], problem: "Save the keys it needs first.", missingKeys: missing };
    if (String(a.name) === "flaky") return { name: a.name, state: "broken", tools: [], problem: "cannot start 'node': No such file or directory (os error 2)", missingKeys: [] };
    return { name: a.name, state: "ok", tools: ["search_notes", "add_note", "list_notes"], problem: null, missingKeys: [] };
  },
  mcp_add_program: (a) => { mcpRows.push({ name: String(a.name), scope: String(a.scope), kind: "program", detail: String(a.commandLine), enabled: true }); mcpKeyState[String(a.name)] = (a.keys as string[]).map((id) => ({ id, set: false })); },
  mcp_keys: (a) => mcpKeyState[String(a.name)] ?? [],
  mcp_key_set: (a) => { mcpKeyState[String(a.name)] = (mcpKeyState[String(a.name)] ?? []).map((k) => (k.id === a.key ? { ...k, set: true } : k)); return mcpKeyState[String(a.name)]; },
  mcp_key_clear: (a) => { mcpKeyState[String(a.name)] = (mcpKeyState[String(a.name)] ?? []).map((k) => (k.id === a.key ? { ...k, set: false } : k)); return mcpKeyState[String(a.name)]; },
  mcp_remove: (a) => { const i = mcpRows.findIndex((x) => x.name === a.name && x.scope === a.scope); if (i >= 0) mcpRows.splice(i, 1); },
  export_session_html: () => ({ fileName: "Fix the report.html", folder: "Downloads" }),
  search_project_sessions: (a) => (sessions[String(a.projectId)] ?? []).filter((s) => s.title.toLowerCase().includes(String(a.query).toLowerCase())).map((s) => ({ ...s, snippet: `…${a.query}…` })),
  search_all_sessions: (a) => Object.entries(sessions).flatMap(([pid, list]) => list.filter((s) => s.title.toLowerCase().includes(String(a.query).toLowerCase())).map((s) => ({ ...s, snippet: `…${a.query}…`, projectId: pid, projectName: projects.find((p) => p.id === pid)?.name }))),
  list_files: () => [{ name: "README.md", isDir: false }, { name: "report.txt", isDir: false }],
  open_project_file: () => undefined,
  reveal_project_file: () => undefined,
  step_picture: () => ({ kind: "image", mime: "image/png", base64: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==" }),
  project_media_info: (a) => (/\.mp4$/.test(String(a.path)) ? { kind: "video", mime: "video/mp4", size: 1_200_000, playable: true } : /\.html?$/.test(String(a.path)) ? { kind: "page", mime: "text/html", size: 900, playable: false } : Promise.reject("That is not a page, picture or video the window can show.")),
  project_video: () => new ArrayBuffer(16),
  first_page: () => null,
  preview_file: (a) => ({ kind: "text", text: `contents of ${a.path}`, truncated: false }),
  start_conversation: (a) => {
    const start = () => {
      if (a.resume && a.resume === boot.get("gone")) throw new Error("the saved chat is damaged");
      channelId = Number(String(a.onEvent).split(":")[1] ?? String((a.onEvent as { id?: number })?.id));
      seq = 0; // a new channel counts its messages from zero
      const sessionId = a.resume ? String(a.resume) : boot.has("several") ? `live${run + 1}` : "live";
      open.set(run + 1, { channel: channelId, seq: 0, sessionId });
      state.view = { ...state.view, sessionId };
      return { run: ++run, sessionId, resumed: Boolean(a.resume), history: a.resume && boot.has("last") ? savedLines(String(a.resume)) : [], team: mockFlags.team };
    };
    return slow ? new Promise((r) => setTimeout(r, slow)).then(start) : start();
  },
  set_team_mode: (a) => { mockFlags.team = Boolean(a.on); },
  session_view: () => state.view,
  fork_chat: () => {
    const copy = `copy-of-${state.view.sessionId}`;
    for (const list of Object.values(sessions)) { const from = list.find((s) => s.id === state.view.sessionId); if (from) list.unshift({ ...from, id: copy, title: `Copy of ${from.title}` }); }
    state.view = { ...state.view, sessionId: copy };
    return null;
  },
  needs_model: () => mockFlags.noAi,
  list_modules: () => ({ modules: [{ id: "finance", name: "LiOS Finance", version: "0.1.0", description: "Valuation, risk, portfolio and fixed-income calculations, and SEC EDGAR data.", publisher: "Limuria Intelligence LLP", enabled: true, network: ["data.sec.gov"], files: "its own folder only", secrets: [], licensed: false, servers: ["calc", "data"], canRollBack: false, dataBytes: 2_400_000, reviewed: true, signedBy: "Limuria Intelligence LLP", licence: { state: "free" }, licenceBlocked: false, display: { bond_price: { title: "Bond price", headline: [{ field: "cleanPricePct", label: "Price", unit: "% of face value", decimals: 2 }, { field: "modifiedDuration", label: "Sensitivity to rates", unit: "years", decimals: 2 }] } }, tools: { bond_price: { doing: "Working out the bond price…", examples: ["What is a 5% 10-year bond worth at a 6% yield?"] }, dcf_sensitivity: { doing: "Testing the valuation against different rates…", examples: ["How sensitive is this valuation to the discount rate?"] } }, examples: ["Summarise the latest annual report of Apple"] }], problems: [] }),
  list_available_suites: () => ({ offline: false, suites: [{ id: "finance", name: "LiOS Finance", summary: "Valuation, risk, portfolio and fixed-income calculations, and SEC data.", version: "0.1.0", sizeBytes: 349_000_000, licence: { state: "included" }, status: mockFlags.financeAdded ? "on" : "available", installedVersion: mockFlags.financeAdded ? "0.1.0" : undefined, reaches: { network: ["data.sec.gov"], files: "none" }, canAdd: true, freeBytes: 9_000_000_000, needsBytes: 1_047_000_000, dataBytes: 2_400_000 }] }),
  add_suite: (a) => { const id = Number(String((a.onProgress as { id?: number })?.id ?? String(a.onProgress).split(":")[1])); const send = (i: number, message: unknown) => callbacks.get(id)?.({ index: i, message }); [["checking-space", "Checking there is room…"], ["downloading", "Downloading…", 100, 349], ["downloading", "Downloading…", 200, 349], ["verifying", "Checking it came from Limuria…"], ["unpacking", "Unpacking…"], ["preparing", "Getting LiOS Finance ready, about a minute the first time"], ["done", "Added"]].forEach((e, i) => setTimeout(() => send(i, { stage: e[0], message: e[1], done: e[2], total: e[3] }), 60 * i)); return new Promise((r) => setTimeout(() => { mockFlags.financeAdded = true; r(null); }, 60 * 7)); },
  cancel_add: () => null,
  remove_suite: () => { mockFlags.financeAdded = false; return { backupPath: null }; },
  check_module_servers: () => [{ server: "calc", ok: true, tools: ["bond_price", "dcf_sensitivity"], startMs: 700, totalMs: 760, warnings: [], error: null, stderrTail: "" }],
  set_module_enabled: () => null,
  suite_provider_conflict: () => null,
  use_suite_instead: () => [],
  verify_module_files: () => ({ status: "verified", detail: "Every file matches what Limuria Intelligence LLP signed." }),
  module_activity: () => [{ atMs: Date.now() - 60000, module: "finance", server: "calc", tool: "dcf_sensitivity", args: '{ "freeCashFlows": [100, 110, 120], "waccPct": 10 }', ok: true, ms: 640, output: "valuePerShare 154.86" }, { atMs: Date.now() - 120000, module: "finance", server: "data", tool: "sec_filings", args: '{ "ticker": "AAPL" }', ok: false, ms: 91, output: "SEC data unavailable" }],
  loaded_report: () => ({ contextFiles: [{ path: "/Users/you/Projects/acme/AGENTS.md", fromOutside: false }, { path: "/Users/you/.agents/AGENTS.md", fromOutside: true }], tools: ["read", "bash", "mcp__finance_calc_bond_price"], mcpTools: ["mcp__finance_calc_bond_price"] }),
  outside_texts: () => mockTexts,
  switch_outside_text: (a) => { mockTexts = mockTexts.map((t) => (t.id === a.id ? { ...t, on: a.on === true, places: t.places.map((p) => ({ ...p, given: a.on === true })) } : t)); return null; },
  modules_waiting: () => [],
  open_link: () => undefined,
  list_commands: () => [
    { name: "compact", description: "Summarise to free room", hint: null, aliases: [], source: "builtin" },
    ...ownSkillRows.map((r) => ({ name: `skill:${r.name}`, description: r.description, hint: null, aliases: [], source: "skill" })),
    { name: "skill:analyzing-bond-structures", description: "Deconstructs bond indenture terms including covenants and call provisions.", hint: null, aliases: [], source: "skill" },
  ],
  own_skills: () => ownSkillRows,
  skill_add: (a) => { const n = String(a.folder).split("/").pop() ?? "skill"; ownSkillRows.push({ name: n, scope: String(a.scope), description: "Added from a folder." }); return n; },
  skill_remove: (a) => { const i = ownSkillRows.findIndex((x) => x.name === a.name); if (i >= 0) ownSkillRows.splice(i, 1); },
  demo_prompt: () => null,
  demo_settings: () => false,
  send_prompt: () => { if (mockFlags.noAi) throw new Error("Sign in and choose a model in Settings first."); return { status: "completed", text: null }; },
  send_with_its_key: () => null,
  keys_left_out: (args) => String(args?.message ?? "").replace(/sk-[A-Za-z0-9]{12,}/g, "[a key was here]"),
  abort_prompt: () => null,
  stop_conversation: () => null,
  load_history: () => [],
  history_view: () => ({ enabled: true, reason: null, steps: [] }),
  history_compare: () => "diff --git a/notes.txt b/notes.txt\n@@ -1 +1 @@\n-old line\n+new line\n",
  mail_state: () => ({ address: localStorage.getItem("mock-mail") }),
  mail_connect: (a) => { localStorage.setItem("mock-mail", String(a.address)); return { address: a.address }; },
  mail_remove: () => { localStorage.removeItem("mock-mail"); return null; },
  mail_list: () => [{ id: "7", from: { name: "Nora Berg", address: "nora@harbour.example" }, subject: "Figures for Thursday", date: "2027-03-01T08:12:00Z" }],
  mail_read: () => ({ id: "7", from: { name: "Nora Berg", address: "nora@harbour.example" }, subject: "Figures for Thursday", date: "2027-03-01T08:12:00Z", to: [{ name: "", address: "you@home.example" }], cc: [], replyTo: null, text: "Could we go through the figures on Thursday?" }),
  mail_send: () => null,
  mail_waiting: () => [{ id: "7", messageId: "<7@harbour.example>", from: { name: "Nora Berg", address: "nora@harbour.example" }, subject: "Figures for Thursday", date: "2027-03-01T08:12:00Z" }],
  job_runs: () => [],
  mail_blocked: () => localStorage.getItem("mock-hands"),
  read_chat_end: () => null,
  read_chat: (a) => { if (a.sessionId === boot.get("gone")) throw new Error("That chat could not be read."); return savedLines(String(a.sessionId)); },
  ack_events: () => null,
  account_cards: () => !open.size ? Promise.reject("no conversation is running") /* as the host: only a chat's engine knows them */ : [{ id: "anthropic", title: "Sign in with Claude", connected: false, group: "popular" }, { id: "google", title: "Gemini API key", connected: false, group: "key" }, { id: "moonshot", title: "Moonshot (Kimi API)", connected: false, group: "key" }],
  account_list: () => [], account_logout: () => null, account_login: () => null, account_kept: () => ({}), account_keep: () => null, signin_terms: () => ({ agreed: { ...mockTerms.agreed }, off: [...mockTerms.off] }), signin_agree: (a) => { mockTerms.agreed[String(a.providerId)] = { at: 0, words: Number(a.words) }; return null; }, signin_switch: (a) => { mockTerms.off = mockTerms.off.filter((x) => x !== a.providerId).concat(a.on ? [] : [String(a.providerId)]); return null; }, account_moved: () => null,
  account_usage: () => [], picture_providers: () => [], account_resets: () => [], account_use_reset: () => null,
  look_for_models: () => null,
  copy_beside: () => "copy-1",
  get_plan_first: () => (window as unknown as { __planFirst?: boolean }).__planFirst ?? false, set_plan_first: (a) => { (window as unknown as { __planFirst?: boolean }).__planFirst = !!a.on; return null; },
  list_models: () => [{ provider: "fixture", id: "m1", name: "Fixture model", reasoning: true }],
  get_settings: () => ({ endpoint: null, hasKey: false, keyForAnother: false }),
};
// Recordings (src/recordings): two made-up ones, one with its words.
let mockKept = [
  { name: "2026-12-24 1430.wav", made: 1798200000000, bytes: 3_840_000, broken: false, words: true, seconds: null as number | null },
  { name: "2026-12-23 0915.wav", made: 1798090000000, bytes: 1_920_000, broken: false, words: false, seconds: null as number | null },
];
let mockRecording: { since: number; lengthMs: number } | null = null;
Object.assign(handlers, {
  library_view: () => ({ line: null, outsideFrom: "other apps", otherApps: null, packs: [{ id: "finance", title: "Finance", on: true, agents: 1, skills: 2 }], items: [],
    learned: [{ name: "weekly-report", description: "How the weekly report is written here", learnedAt: "2026-12-24T10:00:00Z", projects: ["notes"], chats: 3, text: "Start with the figures. Then what changed.", hidden: false }] }), library_switch: () => null, library_forget: () => null,
  about_info: () => ({ name: "LiOS-Surf", version: "0.0.0 (test window)" }),
  words_ways: () => ({ languages: ["en-US", "de-DE"], installed: ["en-US"] }), words_get: () => null, words_make: (a) => { mockKept = mockKept.map((k) => (k.name === a.name ? { ...k, words: true } : k)); return null; }, words_stop: () => null,
  words_read: (a) => (mockKept.find((k) => k.name === a.name)?.words ? { language: "en-US", seconds: 120, lines: [{ at: 0, text: "Good morning, let us go through the plan." }, { at: 14, text: "The first point is the report for Friday." }] } : null),
  listen_state: () => ({ running: mockRecording, kept: mockKept }), listen_start: (a) => { mockRecording = { since: Date.now(), lengthMs: Number(a.minutes) * 60_000 }; return true; }, listen_stop: () => { mockRecording = null; return null; }, listen_more: () => null,
  listen_play: () => null, listen_alive: () => ({ silent: false, level: 0.4 }), listen_delete: (a) => { mockKept = a.keepWords ? mockKept.map((k) => (k.name === a.name ? { ...k, bytes: 0, seconds: 120 } : k)) : mockKept.filter((k) => k.name !== a.name); return null; },
} satisfies Record<string, Handler>);
// Saved jobs (src/jobs).
let mockJobs: { id: string }[] = [];
Object.assign(handlers, {
  saved_jobs: () => mockJobs, save_job: (a) => { const job = a.job as { id: string }; mockJobs = [...mockJobs.filter((j) => j.id !== job.id), job]; return job; },
  mark_job_run: (a) => { mockJobs = mockJobs.map((j) => (j.id === a.id ? { ...j, lastRunAt: a.at, lastSessionId: a.sessionId, lastFailed: a.failed } : j)); return null; }, delete_job: (a) => { mockJobs = mockJobs.filter((j) => j.id !== a.id); return null; },
} satisfies Record<string, Handler>);

/** A script that runs before the page can bring its own answers (scripts/window/shell-scenes.mjs). */

{ const n = new Map<number, number>(); if (boot.has("team")) Object.assign(handlers, teamMock(boot.get("team")!, (id, message) => { const index = n.get(id) ?? 0; n.set(id, index + 1); callbacks.get(id)?.({ index, message }); })); }
function emitTo(to: number, message: unknown) { const it = open.get(to); if (!it) throw new Error(`no chat ${to}`); if ((message as { kind?: string }).kind === "promptResult") it.saved ??= Date.now(); callbacks.get(it.channel)?.({ index: it.seq++, message: { run: to, ...(message as object) } }); }
if (boot.has("several")) Object.assign(handlers, { chats_at_work: () => ({ most: Number(boot.get("several")) }), bring_front: () => null, let_go: () => null, session_view: (a: Record<string, unknown>) => ({ ...state.view, sessionName: null, sessionId: open.get(Number(a.run))?.sessionId ?? null }) });
Object.assign(handlers, (window as unknown as { __mockHandlers?: Record<string, Handler> }).__mockHandlers);
function emit(message: unknown) {
  if (channelId === null) throw new Error("no conversation is open");
  callbacks.get(channelId)?.({ index: seq++, message: { run, ...(message as object) } });
}

(window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
/** What the window listens for from the host, so a test can raise it: `__mock.raise("signin", { kind: "waiting", ... })`. */
const listening: { event: string; handler: number }[] = [];
const raise = (event: string, payload: unknown) => { for (const [n, l] of listening.entries()) if (l.event === event) callbacks.get(l.handler)?.({ event, id: n + 1, payload }); };
(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
  transformCallback(cb: (m: unknown) => void) { const id = nextId++; callbacks.set(id, cb); return id; },
  unregisterCallback(id: number) { callbacks.delete(id); },
  convertFileSrc: (p: string) => p,
  async invoke(cmd: string, args: Record<string, unknown> = {}) {
    calls.push({ cmd, args });
    if (cmd === "plugin:event|listen") return listening.push({ event: String(args.event), handler: Number(args.handler) });
    if (cmd.startsWith("plugin:")) return null;
    if (typeof args.run === "number" && args.run !== run && !(boot.has("several") && open.has(args.run))) { refused.push(cmd); throw new Error("That chat is no longer open."); }
    const h = handlers[cmd];
    return h ? h(args) : null;
  },
};
/** One snapshot of two helpers (one working, one done) as the host sends it: `__mock.emit({ kind: "helpers", helpers: __mock.sampleHelpers })`. */
const helper = (name: string, job: string, status: string, more: object) => ({ id: `h-opaque-${name}`, name, agent: "task", job, status, stopReason: null, tool: null, toolStartedAt: null, intent: null, tokens: 0, cost: 0, toolCount: 0, contextTokens: null, contextWindow: null, model: "fixture/m1", retry: null, steps: [], elapsedMs: 0, result: null, canStop: status === "working", ...more });
const sampleHelpers = [
  helper("CountLines", "Count the lines in notes.txt", "working", { tool: "read", toolStartedAt: Date.now() - 1200, steps: [{ text: "read notes.txt", suite: null, failed: false }, { text: "glob *.txt", suite: null, failed: false }], elapsedMs: 12000, tokens: 12300, cost: 0.004, toolCount: 1, contextTokens: 9000, contextWindow: 200000 }),
  helper("PriceBond", "Price the bond", "done", { agent: "reviewer", steps: [{ text: "mcp__finance_calc_bond_price faceValue 100", suite: "Finance", failed: false }, { text: "read terms.txt", suite: null, failed: false }], elapsedMs: 8000, tokens: 8100, cost: 0.021, toolCount: 2, result: "The price is 100.00." }),
];
const ps = (text: string, status: string, suite: string | null = null) => ({ text, status, suite });
const mockMemories = [{ bank: "alpha-1", store: "said", id: "m1", text: "The bank is closed on Fridays.", at: "2026-12-23 10:00:00", folder: "alpha", hidden: false }, { bank: "alpha-1", store: "summary", id: "m2", text: "The letters go to Vienna; each has the date at its top. ".repeat(12), at: "2026-12-20 10:00:00", folder: "alpha", hidden: false }, { bank: "beta-2", store: "said", id: "m3", text: "The key is ••••.", at: "2026-12-19 10:00:00", folder: "beta", hidden: true }];
const goal = (status: string) => ({ text: "Get the notes folder in order", status, canPause: status === "active", canResume: status === "paused", tokensUsed: 12400, tokenBudget: 50000 });
/** The task list and goal in each state: `__mock.emit({ kind: "plan", plan: __mock.samplePlans.running })`. */
const samplePlans = {
  running: { state: "running", goal: goal("active"), steps: [ps("Look at the three files", "done"), ps("Price the bond with Finance", "doing", "Finance"), ps("Rename a.txt to a-old.txt", "todo", null), ps("Write a short summary", "todo")] },
  paused: { state: "running", goal: goal("paused"), steps: [ps("Look at the three files", "done"), ps("Price the bond with Finance", "todo", "Finance")] },
  done: { state: "done", goal: goal("done"), steps: [ps("Look at the three files", "done"), ps("Price the bond with Finance", "failed", "Finance"), ps("Rename a.txt to a-old.txt", "skipped", null)] },
};
(window as unknown as Record<string, unknown>).__mock = { openTeam, raise, emit, emitTo, open, calls, refused, state, handlers, projects, flags: mockFlags, sampleHelpers, samplePlans };

// What other AI programs were told and given (src/BringSettings.tsx). A script that ran before keeps its own answers.
const otherSetting = (kind: string, name: string, says: string, more: object = {}) => ({ kind, name, says, here: false, blocked: null, runs: [], keys: [], leftOut: [], off: false, ...more });
Object.assign(handlers, {
  other_settings_programs: () => ["claude", "codex"],
  other_settings: (a: Record<string, unknown>) => a.source === "codex" ? [] : [
    otherSetting("instructions", "CLAUDE.md", "Write plainly."),
    otherSetting("skill", "invoices", "Use when an invoice is written", { runs: ["scripts/run.py"] }), otherSetting("skill", "letters", "Use when a letter is written", { here: true }), otherSetting("skill", "away", "", { blocked: "It is a link to a place outside of that program's folder, so it is not followed." }),
    otherSetting("command", "git/ship", "Send it."),
    otherSetting("server", "mail", "A program on this computer", { runs: ["REGION=eu npx -y mail-server ~/letters"], keys: ["MAIL_TOKEN"] }), otherSetting("server", "web", "https://mcp.example.com/mcp", { leftOut: ["what it sends as Authorization"], off: true }),
  ],
  bring_setting: (a: Record<string, unknown>) => ({ name: a.name, keys: a.name === "mail" ? ["MAIL_TOKEN"] : [], leftOut: a.name === "web" ? ["what it sends as Authorization"] : [], off: a.name === "web", hidden: a.name === "CLAUDE.md" }),
  ...(window as unknown as { __mockHandlers?: Record<string, Handler> }).__mockHandlers,
});

// The person's own helpers (src/OwnHelpers.tsx).
const mockHelpers = [{ file: "letter-reader.md", name: "letter-reader", description: "Reads letters and says what they ask for", words: "Read the letter. Say in three lines what it asks for.", reach: "looks", tools: [] as string[], kept: ["model"], mark: "1", problem: null }];
Object.assign(handlers, {
  own_helpers: () => mockHelpers.map((h) => ({ ...h })),
  save_own_helper: (a: Record<string, unknown>) => {
    const was = a.was as { file: string } | null, typed = a.typed as { name: string; description: string; words: string; reach: string }, at = mockHelpers.findIndex((h) => h.file === was?.file);
    const saved = { ...(at < 0 ? { file: `${typed.name}.md`, tools: [], kept: [], problem: null } : mockHelpers[at]), ...typed, mark: String(Math.random()) };
    if (at < 0) mockHelpers.push(saved); else mockHelpers[at] = saved;
    return saved;
  },
  remove_own_helper: (a: Record<string, unknown>) => { mockHelpers.splice(mockHelpers.findIndex((h) => h.file === (a.was as { file: string }).file), 1); return null; },
  ...(window as unknown as { __mockHandlers?: Record<string, Handler> }).__mockHandlers,
});
