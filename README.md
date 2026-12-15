# pi-simultan

Parallel subagents for Pi. Run several tasks at once, answer questions and change direction while work runs. The coordinator keeps the chat free and shows who works on each goal. You decide what gets done.

## Roles

| Role | Question | Does |
|---|---|---|
| Coordinator | Are we still solving the right problem? | Interprets your request, assigns work, reviews the overall result. |
| `scout` | What do we actually know? | Investigates without editing files. |
| `worker` | What is the smallest change that solves the task? | Implements and checks the change. |
| `advisor` | How could this still be wrong? | Checks the result independently, without editing files. |

Only workers get the [simultan-developer](src/skills/simultan-developer/SKILL.md) skill, for bug fixes, shared behavior changes and regression tests.

## Workflow

- **Question:** the coordinator answers, or a scout investigates.
- **Small fix:** one worker. Independent tasks run in parallel. Work on the same files runs in order.
- **Larger or risky change:** a scout investigates first. You approve the plan in the Go dialog before any edit. High-risk plans include targeted tests and independent review: the advisor checks after implementation. Otherwise the Go dialog offers **Run execution + quick goal check (advisor) afterwards**, which runs that advisor check. The check runs only when implementation finishes without errors or stops. Its verdict sets the ✓/✗/? mark under Done status.
- **Decisions:** routine questions go to the coordinator. Real decisions appear in a dialog for the relevant task. Use Tab to scroll long dialogs. `/team` shows who answered.

Each agent gets its own `task`. The coordinator sets the shared `goalObjective`, `constraints` and `successCriteria`. View them in `/team` or the Go dialog. Follow-ups preserve this mandate. When you explicitly change the goal or permissions, the coordinator uses `reviseGoal: true` with the existing `goalId`, new objective and updated limits. Omitted limits survive; active workers keep their original track. Pending Go or decisions must be resolved first.

The live bar shows the coordinator's event, goal and queue on a separate row. Communication dots are yellow for questions, plan adjustments or queued steering, green for decision follow-up and accent-colored for other active coordination. An empty dot means no active communication. Worker status identifies queued steering and running tools; steering does not interrupt tools.

Scout returns concise findings with paths, line numbers and exact citations. Its `bash` calls are capped at 30 seconds; tighter limits survive. This is not a total time limit for Scout or `codemode`.

### Done status

`done` means the run ended. The summary shows a neutral dot unless an advisor checked the goal:

| Mark | Meaning |
|---|---|
| ✓ verified | All checkers confirmed the criteria and gave both the check and the result. |
| ✗ unmet | At least one check found a concrete gap. |
| ? unverified | The check was aborted, failed or was inconclusive. |

The mark shows the advisor's verdict. Pi does not rerun the checks.

## Commands

| Command / shortcut | Effect |
|---|---|
| `/simultan [on\|off\|status\|clear]` | Toggle live view, show status, or clear finished workers. |
| `/simultan log [on\|off]` | Toggle full I/O logging to `~/.pi/agent/simultan-logs/` (on by default). |
| `/simultan note <text>` | Save a quick friction note to the active log. |
| `Ctrl+Q` or `/q` | Open the next pending question or Go decision. |
| `/stop [id\|all]` | Stop one worker or all workers. |
| `/team` | Show active goals, workers and decisions. |
| `#2 <message>` | Send a message directly to worker #2. |
| Any message while exactly one worker runs | Steers that worker directly (0 ms, bypasses the coordinator). With several workers running, plain messages go to the coordinator; `#id` targets one. |
| `scout: <task>` / `worker: <task>` / `advisor: <task>` | Start a worker in the background. |

Turn the extension on or off with `/simultan on` and `/simultan off`. No restart needed.

## Configuration (optional)

File: `~/.pi/agent/simultan.json` or `.pi/simultan.json`.

By default, roles inherit the active Pi model with these reasoning levels: `scout: medium`, `worker: medium`, `advisor: high`. Override model or reasoning per role if needed:

```json
{
  "enabledByDefault": true,
  "logging": true,
  "evaluatorModel": "azure-digdir/azure:DeepSeek-V4.1-Flash",
  "roles": {
    "scout": { "reasoning": "low" },
    "worker": { "reasoning": "medium" },
    "advisor": { "reasoning": "high" }
  }
}
```

## Install and update

```bash
pi install git:github.com/andreasbalevik/pi-simultan
pi update --extensions
```

## Release

```bash
npm version patch --no-git-tag-version   # or minor / major
# Add a `## [x.y.z] - YYYY-MM-DD` section at the top of CHANGELOG.md
git add package.json CHANGELOG.md
git commit -m "Release v$(node -p 'require(\"./package.json\").version')"
git tag -m "Release v$(node -p 'require(\"./package.json\").version')" "v$(node -p 'require(\"./package.json\").version')"
git push && git push --tags
```
