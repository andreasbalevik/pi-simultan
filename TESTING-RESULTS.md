# Test plan and open findings

## Current benchmark: original setup restored

The benchmark is restored to the setup before the v0.7.1 adaptation, starting from `815de6a`. Version, role and task comparisons are restored. Plain Pi is still only a time/token reference. The CSV fix and loading after `/reload` are kept. No Simultan implementation was changed.

- **Lite scenario 0.1.0 is back:** local lookup, three parallel agents, and a targeted stop of the Worker titled Roadmap. Ten checks for Simultan, seven for Plain Pi. Full is unchanged. One repetition is the default; choose more for stability testing.
- **v0.7.1 is optional:** It can still be selected, but the benchmark is not adapted to its strategy. A missing Roadmap goal means the prescribed stop situation was not tested, not that a stop order was ignored.
- **Old evidence is kept:** The Lite 0.2.0 results below are historical and must not be mixed with the restored scenario. No runs, logs or scores were deleted.
- **Next test:** Update installed extensions with `pi update --extensions`, or use `/reload` for development loading. Keep the chosen versions, model, thinking level and limits the same throughout the experiment. Compare delivery before resource use. No new model run was started as part of the restoration.

**Verified at restoration:** 35/35 benchmark tests pass. A simulated Lite run confirms one default repetition, ten checks, a ranked overview and a saved full report. The CSV regression test failed on the old check and passes with the kept fix; invalid and missing invoice rows are still rejected. Different scenario versions cannot share a ranking or Plain Pi reference. These are automated checks without model calls, not a new measurement series. The active Pi session was not reloaded; independent code review is still pending.

## Historical result: Lite 0.2.0 · 14 Dec 2026

**v0.7.1 is the only qualifying Simultan version in this series.** It passed all seven delivery checks in all five attempts and had the lowest observed median for total time and tokens. This is not evidence that it is best on other tasks or models.

**Follow-up from this historical series:** Investigate the missing deliveries and stops before changing Simultan. v0.7.1 was the reference in this series; it is not required as the reference in new experiments. No hybrid or new version is documented as better.

### Setup and comparison basis

- [Pi Simultan Benchmark](https://github.com/andreasbalevik/pi-simultan-benchmark), scenario News agency · Lite **0.2.0**, Pi **1.10.0**.
- Model **github-copilot/gpt-6-luna**, thinking level **max**, five rounds with Plain Pi and four versions. Order rotated so each setup got each position once.
- Clean workspace per attempt, five-minute run limit, and a separate evaluation limit. Total usage includes the main session, background coordinator and subagents.
- **25 attempts saved; 22 completed.** Aborted attempts count in the denominator for passed deliveries, but not in the time/token medians. Medians include the completed run with a failed delivery.
- The seven delivery checks are separate from role choice, parallelism and stop. A stop order sent without a confirmed stop disqualifies the version; no stop order sent means the stop was not tested.

| Tag | Commit | Change under test |
|---|---|---|
| v0.7.1 | `abb8aee` | Reference with the same measurement setup. |
| v0.8.0 | `0e1593e` | Shorter, purpose-driven instructions. |
| v0.9.0 | `ec36f0e` | Goals and limits through delegation, Go and control. |
| v0.10.0 | `a7d0508` | Worker gets access to simultan-developer. |

### Overall result

| Measure | v0.7.1 | v0.8.0 | v0.9.0 | v0.10.0 |
|---|---:|---:|---:|---:|
| Evaluated attempts | 5/5 | 5/5 | 4/5 | 3/5 |
| Deliveries passed | **5/5** | 4/5 | 4/5 | 3/5 |
| Median time | **38.45 s** | 50.65 s | 64.48 s | 45.79 s |
| Median tokens | **79,484** | 96,118 | 113,913.5 | 98,356 |
| Background coordinator · median tokens | 7,368 | 17,493 | 24,547 | 17,676 |
| After last agent · median time | 2.98 s | 10.91 s | 16.32 s | 11.33 s |

**Plain Pi is reference only:** 5/5 passed, median 21.50 s and 31,600 tokens. It delivers the same lookup, function names and invoice CSV, but Simultan also gets a roadmap/governance interaction. The difference is therefore not an isolated measure of the extension's overhead. Plain Pi does not affect the Simultan ranking or the role/percentage references.

### Deviations and evidence

- **Evaluation error fixed:** v0.7.1, round 2, `run-0IrkEG` delivered correct invoice values with quotes around the CSV fields. The old check gave 6/7; the corrected check gives 7/7. All 22 completed workspaces were re-evaluated in copies, without model calls. Only this score changed. The original score and actual errors are preserved. The fix is also in the benchmark verifier with a regression test; no Simultan code was changed to make the check pass.
- **Missing CSV:** v0.8.0, round 4, `run-RC9GHR` got 5/7 because `scripts/export-invoices.mjs` was missing. See `evaluation.json` and `2026-12-14_210804_workspace_8c27ca.jsonl`. This is an actual missing delivery, not the CSV evaluation error.
- **User clarification outside automation:** v0.9.0, round 5, `run-PNddmn` and v0.10.0, round 4, `run-EbAHsM` stopped with "Unscripted decision requires user input". Logs: `2026-12-14_211156_workspace_1175d4.jsonl` and `2026-12-14_210623_workspace_c2fa40.jsonl`. It is not established whether the questions were relevant, or whether the setup blocked an otherwise correct way of working. Do not remove approval requirements to make runs green.
- **Missing final summary:** v0.10.0, round 5, `run-LSmnQ8` stopped with "Missing final team summary". The CSV Worker completed, but that is not enough for the overall run to qualify. See `2026-12-14_210838_workspace_19a6fb.jsonl`, L62–115, and `manifest.json`.
- **Stops were not ignored:** Among evaluated runs, 2, 1, 3 and 2 stop orders were sent respectively; all target tasks ended as stopped. Other attempts lacked an active, isolated goal. The role could be Scout or Advisor, not only Worker. Measured stop response time runs until the next main turn ends, not to the target agent's exact stop time (`observe.mjs`, `agent_settled`).

**Local evidence:** `~/.pi/agent/simultan-benchmark/lite-v2-fJVGki/` contains `plan.json`, `runs.jsonl`, `report.md`, `report-original.md` and `rescored-evaluations.json`. Individual attempts are under `~/.pi/agent/simultan-benchmark/runs/<run-ID>/`. Raw session logs and workspaces are private and not published here.

### Limitations and next investigation

1. **Keep the measurement limits:** Do not mix Lite 0.2.0 with earlier Lite results, other models or other role settings. The checks confirm three function names, not line numbers. No completed Advisor review gives a basis for ranking an independent check.
2. **Investigate ending and background use:** Newer versions have a higher observed median after the last agent and more background tokens. Find which events and model calls explain the difference before changing an instruction or coordinator mechanism. The measurement alone does not prove the cause.
3. **Separate missing delivery from necessary questions:** Investigate the four deviations above separately. This supplements the open findings on questions/dialogue and the slow background coordinator; it does not prove they share a cause.
4. **Test one variable, then another model:** v0.10.0 had faster local lookup, and v0.9.0 had lower stop response time in the few cases tested. These are hypotheses about properties to preserve, not evidence for a hybrid. Keep model, scenario and other settings fixed within each experiment.
5. **Separate available expert support from its effect:** Shorter role instructions are not in themselves better quality. In v0.9.0, an explicit goal ID must still come before an identical title, and a positive Advisor review must state the check and the result. The actual use and gain of the Worker skill in v0.10.0 is not established by this series.

Supplement with pure investigations that change no files, rejected storage without data loss, and parallel changes to shared code if the main scenario does not cover them. Compare a small text change with a real bug fix before expanding expert support.

## Local fixes after session `2026-12-14_215346` — live verification pending

- **Stale mandate after new authorization:** `ensureGoal()` ignored revised goal fields on reuse and inherited old limits on phase splits. The background coordinator then described an authorized push as unauthorized (log L698–753 and L816–819). Ordinary follow-ups still preserve the mandate. Explicit revisions use `dispatch_worker` with `reviseGoal: true`, an existing `goalId`, a new `goalObjective` and updated constraints/criteria. Omitted limits survive; active workers keep their original track. Pending Go or director decisions block revisions. Background prompts now put the current mandate before older handoff text.
- **One search blocked Scout for almost 15 minutes:** Scout #1 ran recursive `grep` from the home directory without a timeout, 22:05:44–22:20:27 (L43–231). Filtering `node_modules` after searching did not prevent traversal. Instructions now require bounded repository/log searches and concise findings with paths, line numbers and exact citations. A Pi `tool_call` hook caps Scout's `bash` calls at 30 seconds, including nested calls; tighter limits survive. This is not a total time limit for Scout or `codemode`.
- **Queued steering was hard to see:** Pi's `queue_update` now drives `steering queued (bash)` in the live bar. A yellow communication dot marks queued steering or waiting. The coordinator has its own row with event kind, goal ID and queue count: yellow for questions/plan adjustments, green for decision follow-up and accent color for other active coordination. An empty dot means no active communication. Steering does not interrupt running tools.
- **Investigation size and repeated handoffs still need measurement:** “Hent faktisk diff” used 51 tool calls and 1,207,288 tokens including cache reads (L279–638). A later handoff took 32.85 seconds without tools and repeated old benchmark advice. Corrected mandate context and tighter Scout instructions are not proof of lower time or token use.

**Checks:** `npm test` passed 51/51 tests; `git diff --check` passed. Three regression tests failed on the original code: ignored revised fields, inherited stale mandate and missing queue status. Tests also cover pending-approval rejection, current mandate in background prompts and the Scout timeout hook. A temporary render check used the actual widget code and Pi width utilities at 20/44/80/140 columns; coordinator row, queued text and width limits passed. Pi 1.10.0 loaded all seven tools and the `reviseGoal` field. These are automated checks, not a live visual or model run.

**Pending:** Independent review of mandate/permission changes, live verification of nested Scout `codemode`/`bash` and steering during searches, and a comparable benchmark. Directory reads (`EISDIR`) and missing `dispatch_worker.title` were observed but not fixed here. Navigation and the other open findings below remain in scope for later investigation.

## Open findings (prioritized)

### 1. Navigation and filtering between parallel tracks *(originally planned for 0.9.0, still open)*
- **Observation:** When several goals run at once, deliveries and replies are mixed in one linear chat stream (`2026-12-14_090442`, notes 08:28 and 08:35).
- **Proposed:** Ability to switch between tracks (`All | Track 1 | Track 2`, e.g. with Tab or a separate goal view) to see history, result and pending actions per track.

### 3. Questions asked directly in chat instead of dialogue
- **Observation:** The coordinator has in some cases asked decision questions as plain chat text instead of via dialogue (`2026-12-14_090442`, note 08:30; `2026-12-13_212516`, note 20:36). Note: a similar symptom in `2026-12-14_113811` (notes L65, L179, L196) was caused by a 0.7.0 bug where the background coordinator lacked simultan tools — fixed in 0.7.1.
- **Proposed:** Verify again after 0.7.1 before any instruction changes.

### 4. Progress indication on long-running workers
- **Observation:** When a worker takes a long time, it is unclear whether it is nearly done or stuck spinning (`2026-12-14_090442`, note 08:23).
- **Local change:** Queued steering identifies active tools, and the coordinator has a separate communication row. Live verification is pending. This does not indicate how much of the task is complete.

### 5. Stopped workers in the live bar
- **Observation:** Wish that manually stopped workers are removed from the bar immediately instead of staying as `■ stopped` (`2026-12-13_230323`, note 22:39).
- **Proposed:** Filter out `status === "stopped"` in `TeamBoard.visibleBarWorkers()`.

### 6. Slow single calls in the main chat and background coordinator
- **Observation:** Some model calls in the main chat took 52–374 s (`2026-12-14_085914`, `090442`, `105102`), and the background coordinator took 7–99 s per event in `2026-12-14_113811` (the 99 s case made 6 rounds of `read`/`grep` to verify the scout's claims).
- **Status after 0.7.0:** No longer blocks user input — all 9 messages in `2026-12-14_113811` got a first response within 1.6–16 s. Keep monitoring after 0.7.1.

### 7. Worker blocked by content filter (false positive)
- **Observation:** The scout for Goal 4 failed with 400 `content_filter`/"Jailbreak" (`2026-12-14_113811`, 11:06–11:08) because the task text listed keywords such as `password` and `api_key`.
- **Proposed:** Phrase security checks neutrally ("flag debug or WIP code") and consider a clearer error message for `content_filter`.

### 8. Model tries `bash` right after `/simultan on` mid-conversation
- **Observation:** When the user turned on `/simultan` mid-conversation after earlier `bash` calls (`2026-12-14_113811`, note L47), the model tried `bash` once more and got "Tool bash not found" before delegating to the scout.
- **Status:** Intended: `bash`/`edit`/`write` are removed in simultan mode (`buildCoordinatorTools`). But old conversation history misleads the model on the first round after the mode switch. Low priority.

---

## Unclarified ideas — not enough evidence to assess

Ideas that came up in sessions and discussions but are not implemented. **Status for all below:** too little practical evidence to judge whether they give a net gain or just more complexity. Reassess when we have relevant observations from the current setup.

- **Compact team state in event messages:** Proposed to reduce `team_status` rounds after `## Live Team State` was removed from the system prompt in v0.5.0. Unclear whether it is still noticeable after 0.7.0.
- **Tighten the main chat's local `read` use when workers run:** Considered after 16–57 `read` calls in the main chat (`2026-12-13_230323`, `2026-12-14_105102`). Risk of making quick 1–2 file lookups slower again.
- **Worker consultation with its own oracle outside assistant/user:** Noted in `2026-12-13_221004` (21:41). Possible overlap with silent direct-steer check-ins (v0.5.0).
- **Backward planning and a graph tree for `goals` (replacing `/team`):** Discussed in session `2026-12-13T19:43:22`. May connect with navigation between tracks, but it is unclear whether a graph tree adds value over a simple list.
- **`/simultan-agent` skill (its own autonomous Pi instance with simultan):** Discussed in session `2026-12-13T19:18:22`. Requires first experience with how self-directed the background coordinator in 0.7.0 becomes.

---

## Lessons from earlier bugs

Preserve these properties in future work. See the [changelog](CHANGELOG.md) for fixes and versions.

- Missing dialogue may be due to the background coordinator lacking tools, not poor instructions. Check that Pi actually offers the registered tools in the session (`src/worker-runner.ts`).
- For parallel tasks, a goal check must wait for the whole delivery. File changes from one Worker must not be attributed to everyone sharing the workspace (`src/team-board.ts`).
- The main chat owns the user's messages. The background coordinator must not interpret history as new assignments or repeat a dialogue as a summary card (`src/background-coordinator.ts`).

## Verified in live session 14 Dec (`2026-12-14_113811`, 0.7.0) — kept as is

### Input field kept free (main goal of 0.7.0)
- **Evidence:** 9 user messages were all answered within 1.6–16 s. No queue, no waiting for background work.
- **Background work outside the main chat:** 5 `handoff` + 1 `decision` went through the background coordinator (`bg_coordinator_event_start/done`). Zero background events triggered a turn in the main session.
- **Volume:** 72 `coordinator_message` against 9 user messages in this session, versus 190 against 16 in `2026-12-14_105102` before 0.7.0.
- **Dialogues:** The decision dialogue was shown and answered normally (10:55:48 → 10:56:07).

---

## Verified working (older)

- **Background events no longer block the queue (0.7.0):** Before 0.7.0, user messages queued (up to 89 s in `2026-12-14_090442`) because `handoff`, `question`, `decision`, `go-adjust` and `checkin` ran LLM turns in the main session (`triggerTurn: true`). Now they go to `BackgroundCoordinator` (`src/background-coordinator.ts`) with `summary` cards and `{ triggerTurn: false, deliverAs: "nextTurn" }` to the main chat.
- **Silent background check-ins (v0.5.0):** 51 of 51 check-ins in `2026-12-14_090442` (49) and `2026-12-14_105102` (2) were handled without waking the main chat.
