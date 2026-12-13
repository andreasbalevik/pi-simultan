# Changelog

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
