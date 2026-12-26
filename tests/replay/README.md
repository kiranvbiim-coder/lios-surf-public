# Record and replay

Each parity-table row is proved by RECORD then REPLAY, not by a new model run per check.

1. **Record.** `LIOS_RECORD_FRAMES=<file>` makes the engine's event pump write every frame it receives, before projection, as one JSON per line
   (`{"t": ms, "kind": "notification", "frame": {...}}`). Off by default. It exists only in test builds (cargo feature `unverified-engine`,
   `crates/lios-engine/src/record.rs`); a shipping binary cannot record, and the release gate (`scripts/ci/gates.mjs`, `check-release-clean.sh`) fails a
   binary that holds the string `LIOS_RECORD_FRAMES`. Every string goes through the host's own masker as it is written (secrets hidden, home as `~`,
   the engine's name hidden, workspace paths relative); identifiers are renamed `id1`, `id2`, ... (a helper's id is its name, which the window shows, so it stays); a secret cut over two streamed pieces is still
   hidden. The one lossy rule: the engine's slash-command list (0.9 MB, never shown) is cut to two entries. So a log is safe to commit.
2. **Replay.** `lios_engine::replay` (`crates/lios-engine/src/replay.rs`) feeds a log through the pump's own parts (the projector, the helper
   tracker, the tasks tracker, dialog masking) and returns the window events with their recorded times.
   `cargo run -p lios-testkit --example replay -- tests/replay/<id>.jsonl` prints them.
3. **Pin.** `<id>.ui.jsonl` is the golden window-event stream of each log. `cargo test -p lios-testkit --test replay_logs` fails on any difference,
   so a projection change shows as a diff. After an intended change: `LIOS_BLESS=1 cargo test -p lios-testkit --test replay_logs`, then read the diff.
4. **Look.** `scripts/window/replay.mjs` (runs in the eval tool, see its header) plays a golden stream into the real interface on the mock backend at
   the recorded pace and saves screenshots per row group, light and dark, plus the visible text; it also fails on the engine's name, a wire tool
   name, a home folder or a secret-looking string anywhere in the window.

## Run

```
sh scripts/replay/record.sh [id ...]                 # re-record from the real engine + scripted model (about 30 s each)
cargo test -p lios-testkit --test replay_logs         # replay every log, compare with the golden files (about 1 s, no engine)
node scripts/replay/proof.mjs                         # write replay:<id> into the proof column of docs/design/PARITY-TABLE.md
```

Worktrees share one cargo target folder and their artifacts carry the same names, so another checkout's build can look newer than yours and be
reused: `touch crates/lios-engine/src/lib.rs` before a build here if a replay/record import is "unresolved" (`record.sh` does it).

## What replay does and does not cover

It runs the projection, masking, helper and task trackers. It leaves out what needs a live engine or a person's settings: approvals are shown as
the engine asked them (no host card, no policy answer), spend and request limits, the host's usage tally, Suite attribution (a Suite tool is a plain
tool), and host-only events (`decision`, `changed`, `usageWarning`, `resync`). A helper's `elapsedMs` is the replaying computer's clock, so the golden
files hold 0 there. The window step shows the replayed events on the mock backend; it proves what is drawn, not the backend.
The `get_tree` deep reply is a command response, not a frame, so it is not in a log (`deep_chat.rs` covers it); `big-reply` is a long streamed answer.

## The logs

Recorded from the real pinned engine with the scripted model (`record_scenarios.rs`); no real model, no network. Every row listed is one whose
engine frame is in the log; the `proof` cell of that row names the log. A row whose status is `missing` still gets the proof: the replay shows
nothing for that frame, which is what the status says. No status was changed.

| id | group | what it holds | parity rows it proves |
|---|---|---|---|
| `streaming-reasoning` | 1 lifecycle | a turn with streamed reasoning, then the answer | agent_start, agent_end, turn_start, turn_end, message_start, message_end, text_start/end, text_delta, thinking_start/end, thinking_delta, prompt_result (completed), session_settled, turn_end usage, set_widget, available_commands_update |
| `big-reply` | 1 lifecycle | a 12 KB streamed answer | text_delta (long answer) |
| `bash-step` | 2 tools | `bash`: an approved command with streamed output, then one that fails (exit 2) | tool_execution_start / update / end (ok) / end (error), bash, select (approval=true), toolcall_start/delta/end |
| `edit-with-diff` | 3 tools by group | `write` then `edit` of the same file, both approved; the edit carries a diff | edit, write, select (approval=true), tool_stream_update, toolcall_* |
| `block-order` | 1 lifecycle | words, a step, words, reasoning, the answer: every block of a turn stays where it was said | text_start/end, thinking_start/end |
| `write-long` | 3 tools by group | a file of 8 KB is written, then read back: every text longer than the old 2,000 character limit | write |
| `read-tools` | 3 tools by group | `read`, `grep`, `glob`, and a `read` outside the workspace | read, grep, glob, tool_execution_end (ok) |
| `ask-form` | 4 dialogs | the `ask` tool as an HTML form, answered | ask (tool), form, ask tool via form (html) |
| `todo` | 8 todo | the todo tool: init, then each task done; includes the engine's reminders | todo, todo tool result (phases), todo_reminder |
| `helper-run` | 7 helpers | `task` starts one helper; approval, progress, completion, the wake-up turn | task, subagent_lifecycle, subagent_progress, Approval for task (helpers), task tool block in chat |
| `retry` | 3 notes | the model's server answers 503 until the chat's own request has failed three times; the engine retries and succeeds. The engine sends `auto_retry_start` with a fractional `delayMs` (its schema says integer), so the typed decode fails and the host reads that frame raw | auto_retry_start, auto_retry_end |
| `retry-failed` | 3 notes | every request fails; two retries, then the turn ends in an error | auto_retry_start, auto_retry_end (failed) |
| `retry-fallback` | 3 notes | the first model always fails, a fallback model is configured (`retry.fallbackChains`); the engine switches silently and carries on | retry_fallback_applied / succeeded |
| `compaction-manual` | 3 notes | three turns, then the `compact` command; start, end, the summary | manual_compaction_start / end |
| `provider-errors` | 1 lifecycle | the service refuses with 401, 429 and 400, each with its own text, then answers | prompt_result (error), Provider/model error in turn |
| `provider-hangs-up` | 1 lifecycle | the service closes the connection twice without an answer; the engine asks again and sends no frame about it | Provider/model error in turn |
| `picture-by-the-model` | 1 lifecycle | an answer with a picture made by the model (the Responses form) | message_update: image_end |
| `intent-and-stop` | 2 tools | a step with an intent (`tools.intentTracing` switched on), then a long call cut short by Stop | intent field, toolcall_* |
| `tool-eval` `tool-web-search` `tool-ast` `tool-wait` `tool-memory` `tool-browser` `tool-lsp` `tool-checkpoint` `tool-skill` | 3 tools by group | each named tool once or more; the search service, the web page and the language server are small ones on this computer. `tool-ast` also takes one staged change and refuses one | the rows of those tools |
| `tool-debug` `tool-forges` `tool-memory-edit` `tool-context-notes` `tool-security-scan` `tool-web-page` | 3 tools by group | a debugger, GitHub and GitLab through small programs that stand in for `gdb`, `gh` and `glab`; a memory put right and forgotten; notes and a fresh context (`compaction.experimentalContextManagement`); the plan of a security scan; a web page opened with `read` (this engine has no tool called fetch) | the rows of those tools |
| `questions` | 4 dialogs | an add-on asks one question of each kind and is answered; three more end by their own clock and are taken back | select (plain), confirm, input, editor, ask, cancel, dialog and ask timeouts |
| `chat-facts` | 10 session | the thinking level, the model and the name change, by command and by typed line; fast and slow; the context is cleared | session_info_update, config_update, model_changed, thinking_level_changed, clear context |
| `sent-instead` | 10 session | a message sent in place of a running answer | abort_and_prompt |
| `helper-told` | 7 helpers | a running helper is told something | steer_subagent |
| `tool-web-parallel` | 3 tools by group | one answer starts five searches and three page reads at the same time; one search is slow, one is refused, one page does not open; then the same again, all slow, ended by Stop. Made by `parallel_web.rs` (it leaves the log in the target folder), not by `record.sh` | none of its own |
| `helper-tools` `helper-failed` `helper-stopped` | 7 helpers | a helper that runs a command and costs something, one whose model refuses, one that is stopped | subagent_lifecycle, subagent_progress, cancel_subagent, helpers cost |
| `compaction-auto` `compaction-auto-failed` | 9 notes | the engine makes room by itself; the second time the summary is refused. The scenario reports 60,000 tokens and needs `models.offline`, else a small model on the computer writes the summary | auto_compaction_start / end |
| `spend` | 9 notes | the reminder of the spending limit, then the stop | notice (cost-gate), prompt_result (cost refusal) |
| `commands` | 9 notes | typed commands with a short, a long and a refused answer; `/prewalk` answers with a notice | command_output, notice (other source) |
| `extension-error` `settings-warning` | 9 notes | an add-on that throws; a model file that breaks during the chat | extension_error, config_warnings_changed |
| `extension-ui` | 3 notes | an extension (planted in the profile) raises notify x3 (info, warning, error with a secret and a path), set_status x2, set_widget above and below with colour codes, set_editor_text; then clears them | notify, set_status, set_widget, set_editor_text |
| `btw` | 3 notes | the `btw` command: a side question, its streamed answer, a follow-up on the same record | btw_delta / btw_record |
| `context-report` | 3 notes | a turn, then `/context`: the engine's printed table of what fills the context window | session stats |

| `user-mcp-tool` | 3 notes | a stdio MCP server the person added (host list -> the engine's own `mcp.json`) is offered to the model and its tool is called; approval, step, result. The only `mcp__` the window shows is the scripted trigger the person types | G27 (MCP part) |
| `skill-use` | 3 notes | `/skill:<name> <text>`: the engine puts the skill's own text in front of the model | G27 (skills part) |

| `ttsr-rule` | 9 notes (group 4) | a project rule (`.omp/rules/no-synthetic.md`, condition `Synthetic reply`) matches the scripted reply; the engine injects it and the turn is retried | ttsr_triggered |
| `irc-from-helper` | 9 notes (group 4) | a helper (`task`) writes to `agent://Main`; the engine tells the main chat with an `irc_message` | irc_message |
| `advisor-catchup` | 9 notes (group 4) | `advisor.enabled`, `syncBacklog: strict`, the scripted (priced) model as the advisor role: the main loop waits for the review (`advisor_catchup_start` / `_end`, `advisor_yielded`) | advisor_* (catch-up, yield) |
| `queue-update` | 9 notes (group 4) | a slow answer, then a follow-up and a steering message queued behind it, taken in turn | queue_update |
| `goal-set` | 9 notes (group 4) | `goal` create then pause: four `goal_updated` frames; the plan card changes, no transcript line (omp draws none) | goal_updated |
| `synth-group4` | 9 notes (group 4) | **HAND-BUILT, NOT RECORDED**: frames written from the wire schema (first line of the file says `"synthesized": true`) for what the scripted engine cannot be made to send: `advisor_catchup_start` with four named advisors, `advisor_cost_changed`, `cache_warming_*` (hit, billed miss, error, aborted), `todo_auto_clear` after a finished todo list, a two-rule `ttsr_triggered`, an `irc:relay` message | cache_warming_start / end, todo_auto_clear, advisor_cost_changed |

`manifest.json` is the machine-readable form (rows, the window event kinds each replay must contain, and the prompts the window types).

Group 4 window pictures (light and dark, mock backend, real recorded events): `docs/design/group4/` (made with `scripts/window/replay.mjs`, `ttsr-rule`, `irc-from-helper`, `advisor-catchup`, `queue-update`, `goal-set`, `synth-group4`, `todo`; the spend chip in them is the mock's own, not proof of counting).

### Group 4: what could not be provoked

* `todo_auto_clear`: no emitter in the pinned engine's readable text, and a finished list (`todo` log) never sent it. Hand-built.
* `advisor_cost_changed`: the engine sends it after restoring advisor costs on resume; opening the chat again in the same process (`advisor-catchup`) did not. Hand-built.
* `cache_warming_start` / `_end`: the engine warms the prompt cache only for providers that support it (Anthropic's subscription session, some Responses endpoints); the scripted endpoint is not one. Hand-built (frame shape from `vendor/omp-rpc/src/wire.rs`, a billed warm-up carries `usage`).
* `advisor_catchup_start` with named advisors, a multi-rule `ttsr_triggered` and the relay form of `irc_message` are in `synth-group4` only; the recorded logs hold the default advisor (empty list), one rule and the incoming message.
* The recorded rule log holds the scenario's temporary folder in the rule's own `path` fields (`/tmp/lios-safe-.../.lios/rules/...`): the recorder's workspace masking missed it because the temp folder is reached through a symlink. It is not a home folder and no window event shows it (the note shows the rule's name and text only).

## Still needs a real-model recording (or a scenario the scripted model cannot produce)

* **Real reasoning shape**: the engine sends reasoning in one burst after about 10 s of silence; the scripted model streams word by word.
  `thinking_delta`, and the "Thinking..." timing, are proved only for the word-by-word case.
* **Errors and limits**: rpc_frame_error (the engine sends it only for a frame of many megabytes; pinned by a unit test in projector.rs), and every error of a real provider (the recorded texts are in a provider's shape, but ours).
* **Session events**: cache_warming_*, advisor_cost_changed and todo_auto_clear are hand-built, see below.
* **Other dialogs**: set_title (the engine only sends it from an internal path an extension cannot reach), open_url (only the sign-in flow raises it).
* **Helper extras**: subagent_event (nested child events).

Commands the person sends (fork, resume, steer, model and thinking pickers, stats) are not frames: they are not recorded by this harness.

The autoresearch dashboard is a component, not lines: the engine's rpc-ui mode only forwards `set_widget` with a list of lines (or a clear), so an
autoresearch run reaches the window as clears only (visible in every log as `widget` with no lines). Its numbers are in its tool results, not in a widget.

Commands the window sends are not frames: `!` / `!!` (the engine's own `bash` command with `excludeFromContext` for `!!`) is proved on the real engine by
`crates/lios-testkit/tests/user_bash.rs`: the answer holds output, exit code and cancelled; a `!` command reaches the next model request and a `!!` command does not.
The engine streams nothing while that command runs, so the window can only show "Running" and then the whole result. There is no Python command in the rpc: `$` and `$$`
still run `python3` through `bash`.
