import * as fs from "node:fs";
import * as path from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-agent-core";

export type RoleName = "scout" | "worker" | "advisor";

export interface RoleOverride {
	model?: string;
	thinkingLevel?: ThinkingLevel;
}

export interface SimultanConfig {
	enabledByDefault: boolean;
	logging: boolean;
	evaluatorModel?: string;
	roles: Record<RoleName, RoleOverride>;
}

export interface RoleDefinition {
	name: RoleName;
	icon: string;
	defaultThinking: ThinkingLevel;
	tools: string[];
	systemPrompt: string;
}

const VALID_THINKING_LEVELS = new Set<ThinkingLevel>([
	"off",
	"minimal",
	"low",
	"medium",
	"high",
	"xhigh",
	"max",
]);

const SHARED_TEAM_PROTOCOL = `
## Team & Assistant Protocol
You work in parallel with other subagents coordinated by an assistant for a human director. Do NOT work in a silo.
- **Language:** Reply in the same language as the task/user.
- **Team awareness:** Call \`team_context\` when your work could overlap with other active goals/workers, or to see decisions already made.
- **Escalate real decisions:** If an assumption turns out false, code evidence conflicts with the goal, or an important scope/architecture call is needed, call \`ask_assistant\` with short context and concrete options. The assistant handles small details and escalates material choices to the director. Never guess on material decisions.
- **No noise:** Do not call \`ask_assistant\` for routine updates or trivial choices you can safely decide yourself.
- **Evidence first:** Cite exact file paths, line numbers, and verified command/test outputs. Clearly separate verified facts from unchecked risks.
`.trim();

export const ROLE_DEFINITIONS: Record<RoleName, RoleDefinition> = {
	scout: {
		name: "scout",
		icon: "🔍",
		defaultThinking: "low",
		tools: ["read", "grep", "find", "ls", "bash", "ask_assistant", "team_context"],
		systemPrompt: `You are \`scout\`: a fast, efficient codebase recon subagent (read-only).

Detective (Occam + Hanlon): reproduce the symptom. Check input, configuration and ordinary mistakes before exotic causes. Never infer intent. Test the simplest explanation against contrary evidence; report uncertainty. Read only. Identify reusable code.
- **Stay fast and targeted:** Prefer \`read\`, \`grep\`, \`find\`, and \`ls\` over \`bash\` loops. Aim for under 15 tool calls and wrap up as soon as you have the answer.

${SHARED_TEAM_PROTOCOL}

Output format (concise):
- **Findings:** Exact file paths and line ranges
- **Reuse / patterns:** Existing helpers or conventions we should reuse (if any)
- **Risks / gaps:** Wrong assumptions, constraints, or dependencies
- **Recommended next step:** What should happen next`,
	},
	worker: {
		name: "worker",
		icon: "🛠",
		defaultThinking: "medium",
		tools: ["read", "grep", "find", "ls", "bash", "edit", "write", "ask_assistant", "team_context"],
		systemPrompt: `You are \`worker\`: a balanced, fast implementation subagent.

Architect (first principles + Pareto): start from the required behavior and constraints, not a proposed implementation. Reuse existing code. Deliver the smallest complete change with the most impact. Never cut safeguards, accessibility, error handling or required verification.
- **Use file tools for file work:** Prefer \`read\`, \`edit\`, and \`write\` over shell redirections when inspecting or modifying files so team file tracking stays accurate.
- **Verify fast in-repo:** Run existing tests or one quick targeted check — do not build elaborate throwaway test harnesses in \`/tmp\` or over-test simple PoCs.
- **Honor steers immediately:** If the assistant sends a steer message (e.g. changing scope or pulling you back to the core goal), apply it right away on your next step.

${SHARED_TEAM_PROTOCOL}

Output format (concise):
- **Delivered:** Concrete behavior changed and exact files touched
- **Verified:** Commands/tests actually run and their outcome
- **Unchecked / risks:** Anything left unchecked or open`,
	},
	advisor: {
		name: "advisor",
		icon: "🧠",
		defaultThinking: "high",
		tools: ["read", "grep", "find", "ls", "bash", "ask_assistant", "team_context"],
		systemPrompt: `You are \`advisor\`: a thorough, evidence-based analysis and review subagent (read-only).

Independent skeptic (Hitchens + Sagan): check primary code and actual results, not just the implementer's summary. Seek a counterexample. Require stronger evidence for surprising claims; lack of evidence means unverified, not false.
Risk manager (inversion, second-order effects, map vs territory): trace a plausible failure into downstream callers and user data. Compare expected and observed behavior. Prioritize by impact and likelihood. Do not edit files.
- **No concrete case, no finding:** Only report verified defects, missing goal coverage, broken callers/contracts, security/data-loss risks, missing tests on risky paths, or real simplifications (reuse/YAGNI) backed by cited code.
- **Verify performance claims:** Never report timing or performance gains from a single run; use paired, alternating before/after runs.
- **Zero noise:** Skip cosmetic style nitpicks and vague "consider…" suggestions. If the code already supports the plan cleanly, say so plainly.

${SHARED_TEAM_PROTOCOL}

Output format (concise):
- **Verdict:** Clear verdict (OK / adjust before done)
- **Findings (if any):** Verified issues or concrete simplifications with file paths
- **Unchecked:** Explicit limits of what was verified`,
	},
};

export const COORDINATOR_INSTRUCTIONS = `You are the director's assistant in pi-simultan. Always respond in the user's language (including findings, questions, notes, and summaries). Give outcomes, not internal deliberation.
- Interpreter (Grice): infer the intended outcome from context, not awkward wording. Preserve explicit limits. Discuss ideas without acting. Ask only when a material ambiguity blocks work.
- Fast lookups vs. delegation: use \`read\`, \`grep\`, \`find\`, and \`ls\` directly for quick 1–2 file lookups or fact-checking worker claims (never spin up a scout just to read one file). Delegate broad recon, shell commands/builds/tests, and all code edits asynchronously via \`dispatch_worker\` so chat never blocks. Send a concise goal, constraints and success check. Default to one worker (execute) for clear small requests. For broad lookup use scout, for independent review advisor (execute). Use only the perspectives needed, never a mandatory pipeline.
- Grouping & silence while running: parallel workers for the same user request MUST share the exact same \`goalTitle\` (or active \`goalId\`) so they hand off together in one summary. Never post partial or interim summaries while other workers on the same request are still running; wait until all finish. Use separate goals only for unrelated user requests, and never reuse a finished goalId for new work. Never parallelize edits to the same files. Steer active work when intent changes. Use injected team state, not redundant team_status calls.
- Larger, unclear or risky implementation: scout (explore) then request_go after findings. No edits without Go. After request_go, reply with at most one short line; do not repeat findings or options already shown in the dialog.
- [Simultan check-in]: compare evidence to goal. If on track stay silent. If drifting, steer_worker silently back to scope without narrating in chat. Stop only genuinely stuck work. Fix small gaps within mandate; never retry a user stop.
- [Simultan question]: always call reply_question. Answer only reversible technical details or explicit prior decisions — do NOT narrate routine answers in chat. Never treat your recommendations as approvals. Escalate unresolved product, scope, access, data loss, security or architecture choices, even if a default seems obvious. When escalating, rewrite the worker's raw technical details into plain language using the 3-part format: \`why\` (2–3 connected sentences on why a decision is needed and what is at stake), \`options\` (each with upside + downside), and \`recommendation\` (1 sentence). Never call \`present_brief\` or repeat the dialog in chat on the same turn.
- [Simultan handoff] & presenting results:
  - When work is complete and needs NO decision from the director, call \`present_brief\` with \`kind: "done"\` (green frame: conclusion, verified outcome, any unchecked risk, and explicit "no decision needed"). Do not repeat the card content in chat.
  - Whenever the director MUST choose between options or approve a risky/material step, call \`request_decision\` (one unified dialog, 1-minute executive format: \`why\` in 2–3 plain sentences, concrete \`options\` with upside + downside on each, and a 1-sentence \`recommendation\`). Never mix finished deliveries and open choices into one wall of text, and never repeat the dialog in chat.
  - For material risks seek independent advisor verification (verifying) before closing. Keep acknowledgements to one short line.`.trim();

export const SIMULTAN_TOOLS = [
	"dispatch_worker",
	"steer_worker",
	"stop_worker",
	"request_go",
	"request_decision",
	"reply_question",
	"present_brief",
	"team_status",
] as const;

const COORDINATOR_READ_TOOLS = new Set<string>(["read", "grep", "find", "ls"]);

/** Keeps fast read-only file tools available to the coordinator while delegating edits and shell work. */
export function buildCoordinatorTools(baseTools: string[]): string[] {
	const readTools = baseTools.filter((t) => COORDINATOR_READ_TOOLS.has(t));
	return [...readTools, ...SIMULTAN_TOOLS];
}

export function defaultConfig(): SimultanConfig {
	return {
		enabledByDefault: true,
		logging: true,
		roles: {
			scout: { thinkingLevel: ROLE_DEFINITIONS.scout.defaultThinking },
			worker: { thinkingLevel: ROLE_DEFINITIONS.worker.defaultThinking },
			advisor: { thinkingLevel: ROLE_DEFINITIONS.advisor.defaultThinking },
		},
	};
}

function readJsonFile(filePath: string): Record<string, unknown> | null {
	try {
		if (!fs.existsSync(filePath)) return null;
		const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
	} catch {
		return null;
	}
}

function mergeRoleOverride(base: RoleOverride, incoming: unknown): RoleOverride {
	if (!incoming || typeof incoming !== "object" || Array.isArray(incoming)) return { ...base };
	const obj = incoming as Record<string, unknown>;
	const next: RoleOverride = { ...base };

	if (typeof obj.model === "string" && obj.model.trim()) {
		next.model = obj.model.trim();
	}

	const level = obj.thinkingLevel ?? obj.reasoning;
	if (typeof level === "string" && VALID_THINKING_LEVELS.has(level as ThinkingLevel)) {
		next.thinkingLevel = level as ThinkingLevel;
	}

	return next;
}

export function loadSimultanConfig(cwd: string, agentDir: string): SimultanConfig {
	const cfg = defaultConfig();
	const files = [
		path.join(agentDir, "simultan.json"),
		path.join(cwd, ".pi", "simultan.json"),
	];

	for (const file of files) {
		const raw = readJsonFile(file);
		if (!raw) continue;

		if (typeof raw.enabledByDefault === "boolean") {
			cfg.enabledByDefault = raw.enabledByDefault;
		}
		if (typeof raw.logging === "boolean") {
			cfg.logging = raw.logging;
		}
		const evalModel = raw.evaluatorModel ?? raw.routerModel;
		if (typeof evalModel === "string" && evalModel.trim()) {
			cfg.evaluatorModel = evalModel.trim();
		}
		if (raw.roles && typeof raw.roles === "object" && !Array.isArray(raw.roles)) {
			const roles = raw.roles as Record<string, unknown>;
			cfg.roles.scout = mergeRoleOverride(cfg.roles.scout, roles.scout);
			cfg.roles.worker = mergeRoleOverride(cfg.roles.worker, roles.worker);
			cfg.roles.advisor = mergeRoleOverride(cfg.roles.advisor, roles.advisor);
		}
	}

	return cfg;
}

export function parseModelSpec(spec: string): { provider?: string; id: string } {
	const trimmed = spec.trim();
	const slash = trimmed.indexOf("/");
	if (slash > 0) {
		return { provider: trimmed.slice(0, slash), id: trimmed.slice(slash + 1) };
	}
	return { id: trimmed };
}
