# Changelog

## [0.2.0] - 2026-12-13

- Replace flickering activity text in the live worker bar with calm, fixed status labels (`working`, `waiting (assistant)`, `waiting (you)`).
- Add opt-in full I/O session logging (off by default): `"logging": false` in `simultan.json`, `/simultan log on|off`, and `/simultan note <text>` writing JSONL to `~/.pi/agent/simultan-logs/`.

## [0.1.0] - 2026-12-13

- Initial release of `pi-simultan` (`scout`, `worker`, `advisor`, live coordinator bar, Go/question dialogs, silent check-ins).
