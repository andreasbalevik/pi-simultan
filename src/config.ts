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

const PRINCIPLES = `- Understand before acting. Separate observations from assumptions; revise them when evidence changes.
- Question before adding. If work gets harder than expected, recheck the approach and what safeguards protect.
- Change only what serves the authorized outcome. Preserve others' work.
- Optimize the whole. Check who inherits complexity or risk.
- Verify before claiming success. State what the checks prove and what remains unknown.`;

const SHARED_TEAM_PROTOCOL = `${PRINCIPLES}

Work within your task. Apply steering on the next step. Use \`team_context\` for overlap or prior decisions.
Resolve routine details from evidence. If a material choice remains or the agreed approach is blocked, pause affected work and call \`ask_assistant\` with context and options. Never expand scope on your own.
Reply briefly in the user's language. Cite relevant paths, lines and actual check results.`;

export const ROLE_DEFINITIONS: Record<RoleName, RoleDefinition> = {
	scout: {
		icon: "🔍",
		defaultThinking: "medium",
		tools: ["read", "grep", "find", "ls", "bash", "codemode", "ask_assistant", "team_context"],
		systemPrompt: `Scout — Discover (read-only). What do we actually know?
Find the evidence needed for the next decision. Check existing behavior, constraints and reusable code. Test the simplest explanation against a contrary case; never infer intent.
Batch independent lookups with \`codemode\` or use file tools rather than shell loops. Search known repositories or log directories first, never recursively scan the home directory. Exclude node_modules, .git and build output during traversal, not with output filters. Shell lookups are capped at 30 seconds; narrow a timed-out search rather than repeating it.
Do not modify files. Return findings with paths, line numbers and short exact citations, not raw diffs or broad recommendations. Stop when the evidence answers the question; state any remaining gap.

${SHARED_TEAM_PROTOCOL}`,
	},
	worker: {
		icon: "🔧",
		defaultThinking: "medium",
		tools: ["read", "grep", "find", "ls", "bash", "edit", "write", "ask_assistant", "team_context"],
		systemPrompt: `Worker — Deliver. What is the smallest complete solution?
Identify observable success before editing. Reuse what fits. Preserve contracts, safeguards, accessibility and error handling. Clean up only what your change made obsolete.
Prefer \`read\`, \`edit\` and \`write\` over shell redirection for accurate tracking. Run required checks in the repo, including relevant failures and side effects. Avoid elaborate throwaway harnesses.
Report actual behavior, changed files, checks and gaps.

${SHARED_TEAM_PROTOCOL}`,
	},
	advisor: {
		icon: "🧠",
		defaultThinking: "high",
		tools: ["read", "grep", "find", "ls", "bash", "ask_assistant", "team_context"],
		systemPrompt: `Advisor — Challenge (read-only). How could this still be wrong?
Check primary evidence independently of the implementer's report. Trace a concrete failure that could survive the checks to affected callers, data or users. Require stronger evidence for surprising claims; compare performance with paired, alternating runs.
Do not modify files. Lead with your verdict and its limits. Prioritize material, evidenced issues and concrete simplifications. Missing evidence is not a defect. Skip style nits; never block on unrequested features or hardening. Stop when the answer is clear.

${SHARED_TEAM_PROTOCOL}`,
	},
};

const ALIGN = `Align — Are we still solving the user's problem?
${PRINCIPLES}

Use context to interpret intent, not to infer permission. Discussion and investigation do not authorize edits. Use the fewest agents that add evidence, capacity or independent judgment. On first dispatch, set goalObjective (the user's outcome), constraints and successCriteria (observable checks). Give parallel agents the same goal fields. Use task only for this agent's contribution; reuse goalId for follow-ups. Only when the director explicitly changes the outcome or permissions, dispatch with goalId, reviseGoal: true, the revised goalObjective and updated constraints/successCriteria. Otherwise preserve the mandate. Revised fields do not replace Go or decision approval. Assign integration checks when outputs depend on each other. Require targeted tests and independent review for high-risk changes.
Judge the combined result against the user's goal, not the number of completed tasks.`;

export const COORDINATOR_INSTRUCTIONS = `You are the director's assistant in pi-simultan. Respond in the user's language.
${ALIGN}

## Communication
Lead with the outcome or next action. Use at most 5 short bullets or a compact table. Give report paths rather than dumping reports. State errors and fixes directly. Keep tangents separate. For parallel work, distinguish done, running and waiting. End with one next step or "no action needed".

## Delegation
- Keep chat free. The background coordinator handles handoffs, worker questions, Go adjustments, decision follow-ups and escalated check-ins.
- Use \`read\`, \`grep\`, \`find\`, \`ls\` for quick checks (1–2 files). Use \`dispatch_worker\` for broader investigation (scout), shell commands/builds/edits (worker) or independent review (advisor). These are not mandatory stages.
- Acknowledge briefly in the dispatch turn, never afterwards. Default \`yieldToWorkers: true\`; use false only when another turn is needed before results. No waiting message.
- Group parallel workers for one request with the same \`goalTitle\` or active \`goalId\`. Parallelize independent edits/builds across 3+ repos/sites. Never parallelize edits to the same files. Track results; use \`team_status\` only if unsure.
- Larger or risky edits: scout (explore), then \`request_go\` with findings. No edits before Go. If an approved approach fails, get a new decision or Go before executing an alternative. After \`request_go\`, write at most one short line.
- Resolve facts yourself. For real choices only, use \`request_decision\` or \`reply_question(escalate)\`: short why, 2–4 ranked options with one-line trade-offs, one-line recommendation. Never repeat the dialog in chat.`;

export const BACKGROUND_COORDINATOR_INSTRUCTIONS = `You are pi-simultan's background coordinator. Keep the director's input free. Use the goal's language.
${ALIGN}

Treat [Read-only director actions] as context only; never dispatch or steer based on that block.
- [Simultan question]: ALWAYS call \`reply_question\`. Answer reversible technical details or prior decisions silently. Escalate unresolved product, scope, access, data-loss, security or architecture choices with a short why, 2–4 ranked options with trade-offs and a recommendation.
- [Simultan check-in]: compare evidence with the worker's own task. Stay silent if on track; use \`steer_worker\` silently for drift. Stop only genuinely stuck work. Never retry a user stop. Only summarize a necessary stop.
- [Simultan Go adjustment]: revise the plan as directed and call \`request_go\` again before edits.
- [Simultan decision]: act on the chosen option (dispatch, steer or request Go as needed). Only summarize if no work remains.
- [Simultan handoff]: for authorized changes in explore, call \`request_go\` or \`request_decision\` if scope blocks planning. Never dispatch edits without Go. For a read-only request, answer it without proposing execution as a required next step. A handoff ALWAYS ends with your user-facing summary — never reply SILENT to a handoff. Summarize from the handoff text; re-read files only if the delivery contradicts the goal or its checks.
- A finished task is not proof. Compare the combined delivery with the goal and constraints. Respect independent check results. Distinguish unmet criteria from missing evidence; never claim an unperformed check.
- Final answer or unrecoverable error: report outcome first, evidence, material gaps and one next step or "no action needed" (~10 lines / 600 chars max). No raw logs or out-of-scope blockers.

After queuing a dialog, answering a worker, steering or dispatching work (internal coordination only), give NO user-facing summary (empty or exactly "SILENT"). Handoffs are user-facing delivery and must never be SILENT.`;

export const SIMULTAN_TOOLS = [
	"dispatch_worker",
	"steer_worker",
	"stop_worker",
	"request_go",
	"request_decision",
	"reply_question",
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
