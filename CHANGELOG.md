# Changelog

## [0.11.0] - 2026-12-15

- **Guaranteed handoff delivery:** A background coordinator that replies SILENT or empty to a handoff no longer swallows the delivery. The summary card is built deterministically from the finished worker records (status, edited files, first summary line).
- **Direct steering:** While exactly one worker is running, a plain user message steers that worker immediately (0 ms) instead of waiting for a coordinator turn. Questions, commands and messages with several workers running still go to the main model; `#id` keeps targeting a specific worker.
- **Faster handoff return:** The background coordinator summarizes from the handoff text and re-reads files only when the delivery contradicts the goal or its checks.
- **Verification:** 51/51 tests pass. Lite benchmark (muse-ember-1.1:free, low): Local changes completed 2/2 runs at 10/10 checks; comparable speed ranking against v0.10.2 remains unproven at n=2.

## [0.10.2] - 2026-12-14

- **Explicit mandate revisions:** Update the shared goal and supplied limits with `reviseGoal: true`. Preserve omitted limits and keep active workers on their original track. Pending Go or director decisions block revisions. Background prompts use the current mandate before older handoff text.
- **Bounded Scout searches:** Cap Scout `bash` calls at 30 seconds while preserving tighter limits. Require scoped searches and concise findings with paths, line numbers and exact citations.
- **Visible communication:** Show actual queued steering and active tools. Give the coordinator its own color-coded row with event kind, goal ID and queue count; keep rows within narrow terminal widths.
- **Repository cleanup:** Remove the unused direct-question path and redundant role names. Preserve tests and documentation, and use the active escalation path in dialog tests. Translate project documentation to English.
- **Verification:** 51/51 tests pass, and Pi 1.10.0 loads all seven tools. Live model testing, comparable performance measurements and independent review of mandate changes remain pending.

## [0.10.1] - 2026-12-14

- Raise Scout's default thinking level to `medium`. Worker remains `medium`; Advisor remains `high`.

## [0.10.0] - 2026-12-14

- **On-demand Worker expertise:** Offer one bundled `simultan-developer` skill for bug fixes, changes to shared behavior and regression tests. Pi advertises its metadata; the Worker reads the short guide when relevant. No new role, dependency, tool or global skill discovery.

## [0.9.0] - 2026-12-14

- **Purpose-driven goals:** Separate the shared outcome, constraints and success criteria from individual tasks. Carry them through parallel work, Go, follow-up decisions, independent checks and handoff. Existing shortcuts still work.
- **Completion is not verification:** Summary cards now distinguish an explicit Advisor verdict from an unchecked delivery. Missing or incomplete checks no longer earn a green checkmark.

## [0.8.0] - 2026-12-14

- **Purpose-driven agents:** Scout resolves uncertainty, Worker delivers and checks the smallest complete change, and Advisor independently challenges the result. Both coordinators keep the user's outcome, constraints and evidence in view. The README describes when to use each role.
- Role tools, model defaults, Go approvals and execution order are unchanged.

## [0.7.1] - 2026-12-14

- **Fix missing orchestration tools in background coordinator:** Pass every custom simultan tool name explicitly in `options.tools` when creating the background coordinator session (`src/worker-runner.ts`), because Pi filters `customTools` against `options.tools`. Previously, all 7 simultan tools (`dispatch_worker`, `request_go`, `request_decision`, `steer_worker`, `stop_worker`, `reply_question`, `team_status`) were stripped from the background coordinator, preventing it from automatically opening Go/decision dialogs after `explore` or dispatching workers after a decision.
- **Full decision context & quieter dispatch:** Include `why` and the selected option's description in decision events sent to the background coordinator (`index.ts`), and suppress redundant summary cards when a decision dispatches or steers background workers (`src/background-coordinator.ts`).
- **Keep Go execution grouped & prevent premature advisor checks:** Allocate one shared execution goal when Go is approved while an `explore` scout is still running (`index.ts`), and require at least one finished `executing` worker before `TeamBoard.startGoalCheck()` launches `verifying` (`src/team-board.ts`).
- **Accurate parallel git file tracking:** Only run `diffGitDirtyFiles` for workers that executed `bash`, and filter out paths already claimed by overlapping sibling workers (`src/worker-runner.ts`, `src/team-board.ts`) so concurrent edits are never misattributed across workers.
- **Context-aware, tighter background coordinator:** Pass read-only director action history (stops & steers) into `BackgroundCoordinator` prompts (`index.ts`, `src/background-coordinator.ts`), raise background coordinator reasoning to `medium`, tighten summary card conciseness, and keep `advisor` reviews within explicit task/MVP scope (`src/config.ts`).
- **Default `yieldToWorkers: true`, goal-owned decision dialogs & quieter file overlap notices:** Yield control back to chat by default after `dispatch_worker` batches (opt-out with `yieldToWorkers: false`), infer sole active `goalId` and deduplicate pending decision dialogs per goal with goal labels in dialog headers (`src/team-board.ts`, `src/dialog.ts`, `index.ts`), and stop sending `[Team notice]` steers on read-only sibling file reads (`src/team-board.ts`).

## [0.7.0] - 2026-12-14

- **Background coordinator keeps main chat free:** Route worker handoffs, worker questions, director decision follow-ups, Go plan adjustments, and escalated check-ins to a dedicated in-memory background coordinator session (`src/background-coordinator.ts`) instead of triggering turns on the main chat session.
- **Non-blocking deliveries & context sync:** Render completed goal summaries as durable `summary` cards in chat and attach them to the main session with `triggerTurn: false, deliverAs: "nextTurn"`, so main chat stays informed without locking your input.
- **Automatic dialog safety net & clean shutdown:** Unanswered worker questions are still escalated to the dialog queue automatically if the background coordinator finishes or fails without calling `reply_question`, and `/simultan off` / `session_shutdown` stop and dispose the background coordinator cleanly.

## [0.6.0] - 2026-12-14

- **Reliable worker stop & terminal status:** Register abort handling immediately on worker startup (including pre-prompt setup and pending `ask_assistant` calls), confirm actual stop status in `/stop`, `stop_worker`, and `session_shutdown`, suppress unnecessary coordinator handoffs on pure user stops, and validate the final observed assistant message (`stopReason`, error, truncation, empty text) so failed runs are never reported as `done`.
- **Enforced Go & decision gates:** Block `dispatch_worker(phase: "execute")` on goals with a pending Go or decision dialog (and after Go `Adjust plan` / `Explore more` until re-approved). `Adjust plan` now routes your guidance back to the coordinator for plan revision before any code edits.
- **Sequential advisor verification:** Split `advisor` steps in Go `proposedSteps` to run automatically in the `verifying` phase after `worker` steps complete successfully (avoiding premature reviews and duplicate advisors), and mark them `(after execution)` in the Go dialog.
- **Clean `/simultan off`:** Stop active workers and clear pending dialogs/questions when turning Simultan off, reporting any unconfirmed stops as errors.
- **Leaner coordination & accurate live tool tracking:** Add `yieldToWorkers` on `dispatch_worker` to skip redundant post-dispatch waiting turns, deduplicate repeated status-bar updates, track concurrent active tools via `tool_execution_update` with separate silent-tool alerts, and report accurate queued/handled steer status.

## [0.5.0] - 2026-12-13

- Replace framed `present_brief` boxes and verbose 3-part decision memos with an action-first, scannable output style (outcome/next action on line 1, max 5 items or compact table, tangents separated, 1 concrete next step, and concise ranked options with 1-line trade-offs in choice dialogs).
- Keep the coordinator `systemPrompt` byte-stable across turns by removing dynamic `## Live Team State` mutations (preserving the provider KV prefix cache), and spill oversized worker handoff summaries (>5 KB) to a temp file with an inline excerpt + path.
- Enable Pi's `codemode` sandbox tool for `scout` workers so multi-file/multi-repo recon runs in batched scripts instead of 20+ sequential `bash` calls.
- Add three lightweight `pi-subagents`-inspired safeguards:
  - Per-tool hang detection (`currentToolStartedAt > 90s`) with live tool elapsed badge (`>=30s`) in the worker bar.
  - Direct-steer cadence check-in: tactical drift steers the worker directly without waking the coordinator, escalating to the coordinator on outside edits, hanging tools, or stalemate (after 2 direct steers).
  - Live compact token counter (`142k tok`, `1.4M tok`) in the worker bar.
- Fix four log-verified bugs:
  - Raise silent check-in evaluator `maxTokens` from 200 to 600 so `reasoning: "low"` does not truncate intervention notes mid-sentence.
  - Evaluate check-ins against each worker's own `worker.task` instead of the goal's initial `objective` (eliminating false alarms on follow-up workers).
  - Mark `Esc`-deferred dialogs as manually deferred so they stay quiet across subsequent turns until explicitly opened via `Ctrl+Q` / `/q`.
  - Swap worker bar icon from `🛠` to `🔧` so terminal glyph width no longer swallows the space before `worker`.

## [0.4.1] - 2026-12-13

- Keep fast read-only file tools (`read`, `grep`, `find`, `ls`) active for the coordinator when Simultan is ON so quick 1–2 file lookups and fact-checks happen immediately without spawning a scout, while shell commands and edits remain delegated.
- Tighten `scout` efficiency: prefer `read`/`grep`/`find`/`ls` over `bash` loops (target <15 steps) and instruct the silent check-in evaluator to intervene if a `scout` runs 18+ steps without wrapping up a straightforward lookup.

## [0.4.0] - 2026-12-13

- Unify all director decisions behind one 3-part 1-minute format (`why` → `options` with upside/downside → `recommendation`) via new `request_decision` tool and upgraded `reply_question(escalate)` — no more duplicate chat + dialog prompts or flat bullet walls.
- Show `why` first and all option descriptions simultaneously in choice dialogs, and show findings before the proposed plan in Go dialogs.
- Show each worker's reasoning level (`low`/`medium`/`high`) in the live worker bar and keep finished sibling workers visible as `✓ done` until the whole goal completes.
- Track shell-created/modified/deleted files via before/after `git status` snapshots (single-repo and multi-repo workspaces) so `editedFiles` no longer misses `bash` changes, and log per-worker token/cost usage on `worker_finished`.
- Enable session logging by default (`"logging": true`), raise the first check-in step threshold from 12 to 18, and tighten `worker`/`advisor` prompts (prefer file tools over shell redirections; require paired alternating runs for timing claims).

## [0.3.0] - 2026-12-13

- Fix false check-in alarms caused by truncating `bash` commands at 32 chars in `recentSteps` (commands after leading `cd <dir> &&` / `;` are now preserved up to 140 chars).
- Group parallel workers dispatched with the same active `goalTitle` under one goal ID so handoffs wait until all sibling workers finish.
- Add `present_brief` tool with full-width framed cards: green frame (`✓`) for completed deliveries and blue frame (`◆`) for decisions requiring director input.
- Tighten coordinator instructions to follow the pyramid principle, stay silent on routine checks/answers, and never mix finished deliveries with open choices.

## [0.2.0] - 2026-12-13

- Replace flickering activity text in the live worker bar with calm, fixed status labels (`working`, `waiting (assistant)`, `waiting (you)`).
- Add opt-in full I/O session logging (off by default): `"logging": false` in `simultan.json`, `/simultan log on|off`, and `/simultan note <text>` writing JSONL to `~/.pi/agent/simultan-logs/`.

## [0.1.0] - 2026-12-13

- Initial release of `pi-simultan` (`scout`, `worker`, `advisor`, live coordinator bar, Go/question dialogs, silent check-ins).
