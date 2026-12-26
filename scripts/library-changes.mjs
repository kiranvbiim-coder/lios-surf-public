// What scripts/build-library.mjs leaves out of the library, and what it changes in the texts that stay. Decided on 25 December 2026.
// The downloaded sources are never edited: the build applies this list, and fails when a passage named here is no longer there exactly once.
// A change is [passage, new text], or { from, to, put }: everything from `from` up to, not with, `to` (null: the end);
// or { all, put }: every place; or { line }: the one line that holds this goes.

/** Not offered and not in the bundle, so no agent can load them. */
export const LEFT_OUT = {
  skills: [
    // A second way to value a company, with another value than Finance's own sheet; or a double of a kept skill.
    "dcf-model", "model-update", "initiating-coverage", "tear-sheet", "plan-and-run",
    // Needs a paid data service that the app does not have.
    "bond-futures-basis", "bond-relative-value", "earnings-preview-single", "equity-research", "fixed-income-portfolio", "funding-digest",
    "fx-carry-trade", "macro-rates-monitor", "option-vol-analysis", "swap-curve-strategy",
    // Trade ideas and ratings.
    "morning-note",
    // Writes files past the app's own sheet and slides.
    "xlsx-author", "pptx-author",
  ],
  agents: ["dcf-modeller"],
  /** Of the pack "More finance": taken off the list in library-sources.json, named here so that nothing brings them back or points to them. */
  packSkills: ["company-valuation", "earnings-recap", "estimate-analysis", "stock-correlation", "stock-liquidity", "options-payoff", "risk-metrics-calculation", "saas-valuation-compression"],
  /** Nobody has read these yet. */
  packAgents: [
    "accounting-specialist", "actuary", "auditor", "cfo-advisor", "compliance-officer", "controller", "corporate-treasurer", "credit-analyst", "equity-researcher", "esg-analyst",
    "fpa-analyst", "investment-banker", "ma-analyst", "macro-economist", "micro-economist", "pe-analyst", "real-estate-finance", "tax-specialist", "vc-analyst", "wealth-advisor",
    "bookkeeper-and-controller", "tax-strategist", "investment-researcher", "quant-analyst", "risk-manager", "fintech-engineer",
  ],
};

/** Put at the end of a changed text that came from outside; its licence asks that a change is said. */
export const CHANGED = "<!-- Changed by Limuria, 25 December 2026: calls to buy or sell, and names of tools and helpers this app does not have, were taken out. -->";

const NO_CALL = "Give no rating, price target, or buy or sell call.";
const EXCEL = "**Every calculated cell is a formula.** Work in the sheet that is open; if the person asks for a separate .xlsx file, write formula strings into its cells, never results.";

/** Put at the end of every finance agent: the one page (a skill of the Finance add-on), and what a helper can never do: the engine gives it no screen. */
export const AGENT_LINE = "Where the skill `finance-rules` is offered, read it before any finance work; its rules go before this text. You cannot write into the app's screens: give back cell, number, quote and address, and the main chat writes.";

export const CHANGES = {
  "agents/claim-verifier.md": [["tools: read, grep, glob, write", "tools: read, grep, glob, write, web_search"]],
  "agents/sector-researcher.md": [["tools: read, grep, glob, write, edit, ask, todo", "tools: read, grep, glob, write, edit, ask, todo, web_search"]],
  "agents/buyer-list-builder.md": [["tools: read, grep, glob, write, edit, ask, todo", "tools: read, grep, glob, write, edit, ask, todo, web_search"]],
  // ---- agents ----
  "agents/finance-lead.md": [
    ["tools: read, grep, glob, write, edit, ask, todo, task, wait", "tools: read, grep, glob, write, edit, ask, todo, task, wait, web_search"],
    ["dataroom-digester, dcf-modeller, diligence-tracker", "dataroom-digester, diligence-tracker"],
    ["skills: plan-and-run, output-standard", "skills: output-standard"],
    ["All 25 specialists are listed", "All specialists are listed"],
    ["Write `plan.md` as in `plan-and-run`. For each step name the data order (`no-data-rule`).", "Write `plan.md`: one line for each step, with its data order (`no-data-rule`) and the file it leaves behind."],
  ],
  "agents/company-profiler.md": [["skills: tear-sheet, strip-profile, ", "skills: fsi-strip-profile, "]],
  "agents/model-updater.md": [["model-update-safe, model-update, ", "model-update-safe, "]],
  "agents/merger-modeller.md": [["audit-xls, xlsx-author, ", "audit-xls, "]],
  "agents/lbo-modeller.md": [["audit-xls, xlsx-author, ", "audit-xls, "]],
  "agents/three-statement-modeller.md": [["audit-xls, xlsx-author, ", "audit-xls, "]],
  "agents/comps-analyst.md": [["audit-xls, xlsx-author, ", "audit-xls, "]],
  "agents/pitch-builder.md": [["pitch-deck, pptx-author, ", "pitch-deck, "]],

  "packs/legal/agents/compliance-auditor.md": [{ line: "risk-manager" }],
  "packs/research/agents/trend-analyst.md": [{ line: "risk-manager" }],

  // ---- ratings, price targets, long and short ----
  "skills/catalyst-calendar/SKILL.md": [
    ["Helps prioritize attention and position ahead of events.", "Helps prioritize attention ahead of events."],
    ["| Impact (H/M/L) | Our Positioning | Notes |\n|------|-------|---------------|------|-----------------|----------------|-------|", "| Impact (H/M/L) | Notes |\n|------|-------|---------------|------|-----------------|-------|"],
    [" | | Long/Short/Neutral | |", " | | |"],
    ["— expectations and positioning", "— expectations"],
    { from: "**Position Implications:**", to: "### Step 5: Output", put: "**What to watch:**\n- Events that could move companies the person follows, and why\n- Events with only two outcomes, named as such\n\n" + NO_CALL + "\n\n" },
    ["verify against company IR pages and Bloomberg/FactSet closer to the date", "verify against company IR pages closer to the date"],
  ],
  "skills/idea-generation/SKILL.md": [
    ["description: Systematic stock screening and investment idea sourcing. Combines quantitative screens, thematic research, and pattern recognition to surface new long and short ideas.", "description: Systematic stock screening. Combines quantitative screens, thematic research, and pattern recognition to list companies worth a closer look."],
    [', or "pitch me something"', ""],
    ["- **Direction**: Long ideas, short ideas, or both\n", ""],
    ["**Short Screen**", "**Warning Signs Screen**"],
    ["- High short interest with deteriorating fundamentals\n", ""],
    ["For each idea that passes the screen, present:\n\n**[Company Name] — [Long/Short] — [One-Line Thesis]**", "For each company that passes the screen, present the facts and the open questions. " + NO_CALL + "\n\n**[Company Name] — [Why it passed, in one line]**"],
    ["**Thesis (3-5 bullets):**\n- Why this is mispriced\n- What the market is missing\n- Catalyst to realize value", "**What stands out (3-5 bullets):**\n- Which figures passed the screen, with source and date\n- What could explain them\n- What to look at next"],
    ["- Avoid crowded trades — check ownership data, short interest, and how many analysts cover the name\n", ""],
    ["\n- Short ideas need higher conviction — timing is harder and risk is asymmetric", ""],
  ],
  "skills/thesis-tracker/SKILL.md": [
    ["- **Position**: Long or Short\n", ""],
    ['(e.g., "Long ACME — margin expansion', '(e.g., "ACME — margin expansion'],
    ["- **Target price / valuation**: What's it worth if the thesis plays out\n- **Stop-loss trigger**: What would make you exit", "- **What would end the thesis**: The fact that would show it is wrong\n\n" + NO_CALL],
    ["- **Action**: No change / Increase position / Trim / Exit\n", ""],
  ],
  "skills/earnings-preview/SKILL.md": [
    ["to prepare positioning notes, set up bull/bear scenarios, and identify what will move the stock.", "to set up bull/bear scenarios and identify what matters most in the results."],
    ["- Pull consensus estimates via web search (revenue, EPS, key segment metrics)", "- Use the expectations the person gives (revenue, EPS, key segment metrics), with source and date; without them, compare with the company's own guidance and the prior year and say so"],
    ["Build 3 scenarios with stock price implications:\n\n| Scenario | Revenue | EPS | Key Driver | Stock Reaction |\n|----------|---------|-----|------------|----------------|\n| Bull | | | | |\n| Base | | | | |\n| Bear | | | | |", "Build 3 scenarios for the results. " + NO_CALL + "\n\n| Scenario | Revenue | EPS | Key Driver |\n|----------|---------|-----|------------|\n| Bull | | | |\n| Base | | | |\n| Bear | | | |"],
    ["\n- Historical context — how has the stock moved on similar prints?", ""],
    ["Identify the 3-5 things that will determine the stock's reaction:", "Identify the 3-5 things that matter most in these results:"],
    ["[consensus/whisper number]", "[expectation, with its source]"],
    ["what the buy-side expects to hear", "what the company said last time"],
    ["- Trading setup: recent stock performance, implied move from options\n", ""],
    { from: '- "Whisper numbers" from buy-side surveys', to: null, put: "- Never fill in an expectation from memory\n" },
  ],
  "skills/client-review/SKILL.md": [["- Rebalancing trades (if drift exceeds thresholds)", "- Where the weights have moved past the agreed limits"]],
  "skills/ic-memo/SKILL.md": [
    ["writing up a deal, or creating a formal recommendation.", "or writing up a deal."],
    [', "prepare IC materials", or "recommendation memo".', ', or "prepare IC materials".'],
    ["- Recommendation and headline returns", "- The decision asked for, and headline returns"],
    ["**IX. Recommendation**\n- Clear recommendation: Proceed / Pass / Conditional proceed\n- Key conditions or next steps", "**IX. Decision for the committee**\n- What the committee is asked to decide, and what speaks for and against it; the memo does not recommend to invest or to pass\n- Conditions and open points"],
  ],
  "skills/earnings-analysis/SKILL.md": [
    ["- User requests \"initiation report\" → Use different skill\n", "- User requests \"initiation report\" → Say that the app does not write one\n"],
    ["- Company is not already covered → Need initiation first", "- " + NO_CALL],
    ["- ✅ Consensus estimates source (Bloomberg/FactSet/etc. with date)", "- ✅ Source and date of any expectation the person gives; the app has no consensus figures of its own"],
    ["- Page 1: Earnings summary with rating and price target", "- Page 1: Earnings summary"],
    ["- Page 1: Summary with rating, price target, key takeaways", "- Page 1: Summary with key takeaways"],
  ],
  "skills/earnings-analysis/references/best-practices.md": [
    ["Offsets Wholesale Weakness - Maintaining OW, PT $95\"", "Offsets Wholesale Weakness\""],
    ["Ahead of Plan - Raising Estimates, PT to $285\"", "Ahead of Plan\""],
    ["Wines Weak - In-Line, Reiterating Buy\"", "Wines Weak - In Line\""],
    ["Mixed Quarter, Lowering PT to $185\"", "Mixed Quarter\""],
    ["6. **Update price target if material**: If estimates change >5%, usually PT changes too", "6. **No call**: " + NO_CALL],
    ["❌ **Missing price target update**: If estimates changed materially, PT should too\n\n❌ **No investment impact**: Must connect results to thesis and rating", "❌ **No meaning**: Say what the results change in the picture of the company"],
    ["**Valuation & Rating:**\n- [ ] Price target updated (if warranted by results)\n- [ ] If PT unchanged, explicitly maintained\n- [ ] Valuation methodology explained\n- [ ] Rating confirmed or changed with clear rationale\n", "**Thesis:**\n"],
    ["cites consensus source (Bloomberg, FactSet, etc.)", "names the source of the expectation"],
    ["Rating clear? Price target updated? Key takeaways compelling?", "Key takeaways clear, and no call in it?"],
    { from: "\nRating: [MAINTAINED / RAISED / LOWERED] [RATING]", to: "\nDeliverables:", put: "" },
  ],
  "skills/earnings-analysis/references/report-structure.md": [
    ["Rating: [MAINTAIN/RAISE/LOWER] [RATING]\nPrice (as of [date]): $XX.XX\nPrice Target: [OLD → NEW if changed, or MAINTAIN $XXX]\n", "Price (as of [date], with its source): $XX.XX\n"],
    ["■ **Maintaining [RATING] with [raised/unchanged] $XXX price target**\n\n[Investment conclusion paragraph...]", "■ **What the quarter changes in the picture of the company**\n\n[Concluding paragraph, without a call...]"],
    { from: "**DCF Update:**", to: "**Comparable Companies:**", put: "The value of the company comes only from Finance's own valuation sheet. Do not calculate a second one here.\n\n" },
    ["Given [rationale], we believe [premium/discount/inline] valuation is warranted.", "[What may explain the difference.]"],
    { from: "**Price Target Methodology:**", to: "### Updated Estimates Detail", put: "" },
    ["\n- Chart 10: Price target walk (old → new)", ""],
    ["- Clear rating (MAINTAIN OUTPERFORM, RAISE TO BUY, etc.)\n- Updated price target prominently displayed\n", ""],
    ["¹ Bloomberg consensus as of market close November 6, 2024;", "¹ Expectations given by the person, as of November 6, 2024;"],
  ],
  "skills/earnings-analysis/references/workflow.md": [
    ["- **Consensus estimates** - From Bloomberg, FactSet, Refinitiv, or Yahoo Finance", "- **Consensus estimates** - Only what the person gives, with source and date; without it, compare with the company's guidance and the prior year"],
    { from: "### Step 10: Update Valuation & Price Target", to: "## Phase 3: Chart Generation", put: "### Step 10: Value\n\nThe value of the company comes only from Finance's own valuation sheet. Do not calculate a second one here.\n\n### Step 11: No Call\n\n" + NO_CALL + " Say what the results change in the thesis, and what stays open.\n\n" },
    ["- [ ] Price target updated or explicitly maintained\n- [ ] Rating confirmed or changed with rationale\n", "- [ ] No rating, price target, or buy or sell call\n"],
    ["\n- Revised DCF", ""],
    { from: "\nRating: [MAINTAINED / RAISED / LOWERED] [RATING]", to: "\nDeliverable:", put: "" },
  ],
  "packs/finance-more/skills/startup-analysis/SKILL.md": [
    ["End with a verdict: Strong Pass / Lean Pass / Lean Invest / Strong Invest, with reasoning.", "End with what an investor would still have to find out. Give no call to invest or to pass."],
    ["- **Summary** — a short overview that states the three verdicts up front.", "- **Summary** — a short overview of what the three perspectives show."],
    ["and ends with its verdict on the scale defined there — Investment Verdict (Strong Pass / Lean Pass / Lean Invest / Strong Invest), Employment Verdict", "and ends as defined there — open questions for the investor, Employment Verdict"],
  ],
  "packs/finance-more/skills/startup-analysis/README.md": [["defensibility, investment verdict", "defensibility, open questions"]],
  "packs/finance-more/skills/startup-analysis/references/vc-framework.md": [
    { from: "## 6. Investment Verdict Framework", to: null, put: "## 6. What stays open\n\nList what an investor would still have to find out in each area. Give no score and no call to invest or to pass.\n" },
  ],

  // ---- tools and data services the app does not have ----
  "skills/comps-analysis/SKILL.md": [
    { from: "1. **FIRST: Check for MCP data sources**", to: "---\n", put: "1. **First:** what the person gives, and the app's own Finance data (company filings, prices from the person's own account)\n2. **Then:** the companies' filings themselves\n3. **Not from memory, and not from a web search alone:** a figure without a source stays empty and is named\n\n" },
    { from: "**Environment — Office JS vs Python:**", to: "**Formulas", put: EXCEL + "\n\n" },
    ["(S&P Kensho MCP, FactSet MCP, Daloopa MCP, Bloomberg, SEC filings)", "(the person's files, SEC filings)"],
    ["- Note: Prioritize MCP data sources (S&P Kensho, FactSet, Daloopa) if available for better accuracy and traceability\n", ""],
    ["(S&P Kensho MCP, FactSet MCP, Daloopa MCP if available; otherwise Bloomberg, SEC)", "(the person's files, SEC filings)"],
  ],
  "skills/lbo-model/SKILL.md": [
    { from: "### Environment: Office JS vs Python", to: "### Core Principles", put: EXCEL + "\n\n" },
    { from: "### Run Formula Validation", to: "### Section Balancing", put: "### Formula Check\nNo cell may show an error (#REF!, #DIV/0!, #NAME?).\n\n" },
  ],
  "skills/3-statement-model/SKILL.md": [{ from: "**Environment — Office JS vs Python:**", to: "**Formulas over hardcodes", put: EXCEL + "\n\n" }],
  "skills/clean-data-xls/SKILL.md": [{ from: "- **If running inside Excel (Office Add-in / Office JS):**", to: "## Workflow", put: "Work in the sheet that is open; for a separate .xlsx file, write a cleaned copy.\n\n" }],
  "skills/ai-readiness/SKILL.md": [["- **MCP servers** — data room, SharePoint, Google Drive, or a portfolio-ops database if one is connected\n", ""]],
  "skills/accrual-schedule/SKILL.md": [["(from internal-gl MCP)", "(from the ledger export the person gives)"]],
  "skills/roll-forward/SKILL.md": [["via the internal-gl MCP. Cite the query.", "on the ledger export the person gives. Cite file, sheet and rows."]],
  "skills/nav-tieout/SKILL.md": [["(via the nav MCP)", "(the files the person gives)"]],
  "skills/variance-commentary/SKILL.md": [["via the internal-gl MCP", "in the ledger export the person gives"]],
  "skills/break-trace/SKILL.md": [["via the internal-gl MCP, fetch", "in the ledger export, find"], ["via the subledger MCP, fetch", "in the subledger export, find"]],
  "skills/kyc-rules/SKILL.md": [["(via the screening MCP or a provided file)", "(a provided file)"], ["from the screening MCP.", "from the file the person gives; without it, say that no screening was done."], ["| screening MCP result |", "| screening result given |"]],
  "skills/competitive-analysis/SKILL.md": [{ all: "`ask_user_question`", put: "`ask`" }],
  "skills/deck-refresh/SKILL.md": [{ all: "`ask_user_question`", put: "`ask`" }],
  "skills/datapack-builder/SKILL.md": [
    ["SEC filings, web search, or MCP servers. Extract", "SEC filings, or web search. Extract"],
    ["SEC filings, web search, or MCP server access into", "SEC filings, or web search into"],
    ["web search for public filings, or MCP server data", "or web search for public filings"],
    ["URLs for web sources, server references for MCP data)", "URLs for web sources)"],
  ],
  "skills/fsi-strip-profile/SKILL.md": [
    ["Bloomberg, FactSet, CapIQ (price, shares,", "the app's Finance data or the person's files (price, shares,"],
    ["- **Estimates**: FactSet/CapIQ consensus for NTM revenue, EBITDA, EPS", "- **Estimates**: only what the person gives for NTM revenue, EBITDA, EPS, with source and date; otherwise leave them out"],
  ],
};
