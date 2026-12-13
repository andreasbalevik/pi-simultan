# Changelog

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
