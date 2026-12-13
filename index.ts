import {
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	type Component,
	Text,
	truncateToWidth,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import {
	COORDINATOR_INSTRUCTIONS,
	loadSimultanConfig,
	ROLE_DEFINITIONS,
	type RoleName,
	type SimultanConfig,
} from "./src/config.ts";
import { showSimultanDialog } from "./src/dialog.ts";
import { SessionLogger } from "./src/logger.ts";
import {
	detectCheckInReason,
	formatAssistantQuestion,
	formatElapsed,
	formatGoalHandoff,
	formatWorkerCheckIn,
	type GoalPhase,
	type GoDecision,
	parseQuickShortcut,
	phaseLabel,
	type ProposedStep,
	TeamBoard,
	truncate,
	type WorkerRecord,
	workerStatusLabel,
} from "./src/team-board.ts";
import {
	evaluateWorkerCheckIn,
	spawnWorker,
	type WorkerQuestionRequest,
} from "./src/worker-runner.ts";

const STATUS_KEY = "simultan";
const WIDGET_KEY = "simultan-workers";
const CARD_ENTRY_TYPE = "simultan-card";
const MODE_ENTRY_TYPE = "simultan-mode";

const SIMULTAN_TOOLS = [
	"dispatch_worker",
	"steer_worker",
	"stop_worker",
	"request_go",
	"request_decision",
	"reply_question",
	"present_brief",
	"team_status",
] as const;
const SIMULTAN_TOOL_SET = new Set<string>(SIMULTAN_TOOLS);

interface CardEntryData {
	kind: "spawn" | "steer" | "decision" | "delivery" | "action_needed" | "error" | "stopped";
	goalId: number;
	workerId?: number;
	role?: RoleName;
	title: string;
	body: string;
	timestamp: number;
}

/** Renders a full-width colored Unicode frame (green for deliveries, blue for decisions). */
function createFramedCard(
	title: string,
	body: string,
	borderToken: "success" | "border",
	bgToken: "toolSuccessBg" | "selectedBg",
	theme: ExtensionContext["ui"]["theme"],
): Component {
	return {
		render(width: number) {
			const boxW = Math.max(28, width);
			const innerW = boxW - 4; // "│ " + content + " │"
			const bg = (s: string) => theme.bg(bgToken, s);
			const bdr = (s: string) => theme.fg(borderToken, s);

			const label = truncateToWidth(` ${title} `, Math.max(6, boxW - 6));
			const labelW = visibleWidth(label);
			const rightRule = Math.max(1, boxW - 3 - labelW);
			const top = bg(`${bdr("╭─")}${bdr(label)}${bdr(`${"─".repeat(rightRule)}╮`)}`);
			const bottom = bg(bdr(`╰${"─".repeat(boxW - 2)}╯`));

			const rawLines = body.split("\n");
			const wrapped: string[] = [];
			for (const raw of rawLines) {
				if (raw.trim() === "") {
					wrapped.push("");
					continue;
				}
				const parts = wrapTextWithAnsi(raw, innerW);
				for (const part of parts) {
					wrapped.push(part);
				}
			}

			const rows = wrapped.map((line) => {
				const clipped = truncateToWidth(line, innerW);
				const pad = " ".repeat(Math.max(0, innerW - visibleWidth(clipped)));
				return bg(`${bdr("│")} ${theme.fg("text", clipped)}${pad} ${bdr("│")}`);
			});

			return [top, ...rows, bottom];
		},
		invalidate() {},
	};
}

export default function simultanExtension(pi: ExtensionAPI) {
	const board = new TeamBoard();
	let config: SimultanConfig = loadSimultanConfig(process.cwd(), getAgentDir());
	let enabled = config.enabledByDefault;
	let logger = new SessionLogger(getAgentDir(), process.cwd(), config.logging);
	let toolsBeforeSimultan: string[] | null = null;
	let lastCtx: ExtensionContext | null = null;
	let dialogOpen = false;
	let tickTimer: ReturnType<typeof setInterval> | null = null;

	function applyToolLoadout(isEnabled: boolean) {
		const current = pi.getActiveTools();
		if (isEnabled) {
			if (!toolsBeforeSimultan) {
				toolsBeforeSimultan = current.filter((t) => !SIMULTAN_TOOL_SET.has(t));
			}
			pi.setActiveTools([...SIMULTAN_TOOLS]);
			return;
		}

		if (toolsBeforeSimultan) {
			pi.setActiveTools(toolsBeforeSimultan);
		} else {
			pi.setActiveTools(current.filter((t) => !SIMULTAN_TOOL_SET.has(t)));
		}
	}

	function syncStatus(ctx?: ExtensionContext | null) {
		if (ctx) lastCtx = ctx;
		const c = ctx ?? lastCtx;
		if (!c?.ui?.setStatus) return;

		let theme: ExtensionContext["ui"]["theme"];
		try {
			theme = c.ui.theme;
			if (!theme?.fg) return;
		} catch {
			return;
		}

		if (!enabled) {
			c.ui.setStatus(STATUS_KEY, undefined);
			return;
		}

		const activeCount = board.activeWorkers().length;
		const waitingCount = board.pendingDialogCount();
		const indicator = activeCount > 0 || waitingCount > 0 ? theme.fg("accent", "●") : theme.fg("dim", "○");
		const base = `${indicator} ⚡ ${theme.fg("muted", "simultan: ")}${theme.fg("text", "ON")}`;
		const extra = waitingCount > 0
			? ` ${theme.fg("warning", `[⏳ ${waitingCount} waiting · Ctrl+Q]`)}`
			: activeCount > 0
				? ` ${theme.fg("accent", `[${activeCount} active]`)}`
				: "";

		c.ui.setStatus(STATUS_KEY, base + extra);
	}

	/** Ephemeral bar above input: appears while workers run or dialogs wait, disappears cleanly when done. */
	function syncWidget(ctx?: ExtensionContext | null) {
		if (ctx) lastCtx = ctx;
		const c = ctx ?? lastCtx;
		if (!c?.hasUI || !c.ui.setWidget) return;

		const visible = board.visibleBarWorkers();
		const active = board.activeWorkers();
		const waitingCount = board.pendingDialogCount();

		if (visible.length === 0 && waitingCount === 0) {
			c.ui.setWidget(WIDGET_KEY, undefined);
			return;
		}

		c.ui.setWidget(
			WIDGET_KEY,
			(_tui, theme) => ({
				render(width: number) {
					const lines: string[] = [];
					const safeW = Math.max(44, width);

					const activeLabel = active.length > 0 ? `${active.length} active` : "";
					const qBadge = waitingCount > 0
						? theme.fg("warning", `⏳ ${waitingCount} waiting (Ctrl+Q)`)
						: "";
					const headerParts = [theme.fg("dim", "── simultan"), activeLabel ? theme.fg("accent", activeLabel) : "", qBadge]
						.filter(Boolean)
						.join(" · ");
					lines.push(truncateToWidth(headerParts, safeW));

					for (const w of visible) {
						const roleDef = ROLE_DEFINITIONS[w.role];
						const elapsed = formatElapsed(w.startedAt, w.finishedAt);
						const badge = w.status === "waiting"
							? theme.fg("warning", "⏳")
							: w.status === "done"
								? theme.fg("success", "✓")
								: w.status === "error"
									? theme.fg("error", "✗")
									: w.status === "stopped"
										? theme.fg("dim", "■")
										: theme.fg("accent", "●");
						const statusColor = w.status === "waiting"
							? "warning"
							: w.status === "done"
								? "success"
								: w.status === "error"
									? "error"
									: "muted";
						const baseStatus = workerStatusLabel(w, board);
						const statusText = w.thinkingLevel ? `${baseStatus} (${w.thinkingLevel})` : baseStatus;
						const progress = w.editedFiles.size > 0
							? ` · ${w.editedFiles.size} ${w.editedFiles.size === 1 ? "file" : "files"}`
							: w.toolCount > 0
								? ` · ${w.toolCount} ${w.toolCount === 1 ? "step" : "steps"}`
								: "";
						const line = `  ${badge} ${theme.fg("accent", `#${w.id}`)} ${theme.fg("dim", `${roleDef.icon} ${w.role.padEnd(7)}`)} ${theme.fg("text", truncate(w.title, 26))} ${theme.fg(statusColor, `· ${statusText}`)} ${theme.fg("dim", `(${elapsed}${progress})`)}`;
						lines.push(truncateToWidth(line, safeW));
					}

					return lines;
				},
				invalidate() {},
			}),
			{ placement: "aboveEditor" },
		);
	}

	function maybeTriggerCheckIn(worker: WorkerRecord) {
		if (!enabled) return;
		const reason = detectCheckInReason(worker);
		if (!reason) return;
		board.markCheckIn(worker.id);
		const goal = board.getGoal(worker.goalId);
		const checkInPrompt = formatWorkerCheckIn(worker, goal, reason);
		const ctx = lastCtx;

		const escalateToCoordinator = (evaluatorNote?: string) => {
			if (!enabled || worker.status !== "running") return;
			logger.log("checkin_escalated", { workerId: worker.id, goalId: worker.goalId, reason, evaluatorNote });
			pi.sendMessage(
				{
					customType: "simultan-checkin",
					content: formatWorkerCheckIn(worker, goal, reason, evaluatorNote),
					display: false,
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
		};

		logger.log("checkin_triggered", { workerId: worker.id, goalId: worker.goalId, reason });

		if (!ctx) {
			escalateToCoordinator();
			return;
		}

		// Evaluate silently with a low-reasoning call; wake the coordinator only when intervention is needed.
		void evaluateWorkerCheckIn({ pi, ctx, config, worker, checkInPrompt })
			.then((verdict) => {
				logger.log("checkin_evaluated", {
					workerId: worker.id,
					goalId: worker.goalId,
					action: verdict.action,
					note: verdict.note,
				});
				if (verdict.action === "intervene") {
					escalateToCoordinator(verdict.note);
				}
			})
			.catch(() => {
				escalateToCoordinator();
			});
	}

	function handleAssistantQuestion(req: WorkerQuestionRequest, ctx: ExtensionContext) {
		logger.log("question_asked", {
			workerId: req.workerId,
			question: req.question,
			context: req.context,
			options: req.options,
			simultanEnabled: enabled,
		});
		if (!enabled) {
			board.enqueueQuestion(req);
			void maybeOpenDialog(ctx, false);
			return;
		}
		const item = board.enqueueAssistantQuestion(req);
		if (!item) return;
		const goal = board.getGoal(item.goalId);
		pi.sendMessage(
			{
				customType: "simultan-question",
				content: formatAssistantQuestion(item, goal),
				display: false,
			},
			{ triggerTurn: true, deliverAs: "followUp" },
		);
	}

	function ensureTickTimer() {
		const hasActive = board.activeWorkers().length > 0;
		if (hasActive && !tickTimer) {
			tickTimer = setInterval(() => {
				for (const w of board.activeWorkers()) {
					maybeTriggerCheckIn(w);
				}
				syncWidget();
				syncStatus();
			}, 1000);
		} else if (!hasActive && tickTimer) {
			clearInterval(tickTimer);
			tickTimer = null;
		}
	}

	board.subscribe(() => {
		syncWidget();
		syncStatus();
		ensureTickTimer();
	});

	function appendCard(data: Omit<CardEntryData, "timestamp">) {
		pi.appendEntry<CardEntryData>(CARD_ENTRY_TYPE, {
			...data,
			timestamp: Date.now(),
		});
	}

	function launchWorker(
		ctx: ExtensionContext,
		params: {
			goalId?: number;
			goalTitle?: string;
			goalObjective?: string;
			phase: GoalPhase;
			role: RoleName;
			title: string;
			task: string;
		},
	): { goalId: number; worker: WorkerRecord } {
		const goal = board.ensureGoal({
			goalId: params.goalId,
			title: params.goalTitle ?? params.title,
			objective: params.goalObjective ?? params.task,
			phase: params.phase,
			needsGoalCheck: false,
		});

		const worker = spawnWorker({
			pi,
			ctx,
			board,
			config,
			goalId: goal.id,
			phase: params.phase,
			role: params.role,
			title: params.title,
			task: params.task,
			onAssistantQuestion: (req) => handleAssistantQuestion(req, ctx),
			onProgressCheck: (w) => maybeTriggerCheckIn(w),
			onWorkerFinished: (doneWorker) => handleWorkerFinished(doneWorker, ctx),
			onLog: (type, data) => logger.log(type, data),
		});

		return { goalId: goal.id, worker };
	}

	function isEditorEmpty(ctx: ExtensionContext): boolean {
		try {
			return (ctx.ui.getEditorText?.() ?? "").trim().length === 0;
		} catch {
			return false;
		}
	}

	async function maybeOpenDialog(ctx: ExtensionContext | null, force: boolean) {
		const c = ctx ?? lastCtx;
		if (!c || c.mode !== "tui" || dialogOpen) return;
		if (board.pendingDialogCount() === 0) return;
		if (!force && !isEditorEmpty(c)) return;

		dialogOpen = true;
		try {
			while (board.pendingDialogCount() > 0) {
				if (!force && !isEditorEmpty(c)) break;
				const next = board.peekDialog();
				if (!next) break;

				logger.log("dialog_shown", {
					dialogId: next.id,
					kind: next.kind,
					goalId: next.goalId,
					workerId: next.kind === "question" ? next.workerId : undefined,
					title: next.kind === "question"
						? next.workerTitle
						: next.kind === "decision"
							? next.title
							: next.goalTitle,
					question: next.kind === "question" ? next.question : undefined,
					why: next.kind === "decision" ? next.why : next.kind === "question" ? next.why : undefined,
				});
				const outcome = await showSimultanDialog(c, next, board);
				logger.log("dialog_outcome", {
					dialogId: next.id,
					kind: next.kind,
					goalId: next.goalId,
					answered: outcome.answered,
					answer: outcome.answered && (outcome.kind === "question" || outcome.kind === "decision")
						? outcome.answer
						: undefined,
					choice: outcome.answered && outcome.kind === "go" ? outcome.choice : undefined,
				});
				if (!outcome.answered) {
					board.deferDialog(next.id);
					c.ui.notify("Dialog deferred — press Ctrl+Q or type /q when ready.", "info");
					break;
				}

				if (outcome.kind === "question" && next.kind === "question") {
					const resolved = board.resolveQuestion(next.id, outcome.answer);
					if (resolved) {
						appendCard({
							kind: "decision",
							goalId: next.goalId,
							workerId: next.workerId,
							role: next.workerRole,
							title: next.workerTitle,
							body: `Question: ${next.question}\nAnswer: ${outcome.answer}`,
						});

						const source = board.getWorker(next.workerId);
						if (source && source.touchedFiles.size > 0) {
							for (const other of board.activeWorkers()) {
								if (other.id === next.workerId) continue;
								const shares = Array.from(source.touchedFiles).some((f) => other.touchedFiles.has(f));
								if (shares) {
									void other.steer?.(
										`[Team decision for #${next.workerId} "${next.workerTitle}"] ${truncate(next.question, 90)} → ${outcome.answer}`,
									);
								}
							}
						}
					}
				} else if (outcome.kind === "decision" && next.kind === "decision") {
					const resolved = board.resolveDecision(next.id, outcome.answer);
					if (resolved) {
						appendCard({
							kind: "decision",
							goalId: next.goalId,
							title: next.title,
							body: `Decision: ${outcome.answer}`,
						});
					}
				} else if (outcome.kind === "go" && next.kind === "go") {
					const resolved = board.resolveGo(next.id, outcome.choice);
					if (resolved) {
						appendCard({
							kind: "decision",
							goalId: next.goalId,
							title: `Goal ${next.goalId}: ${next.goalTitle}`,
							body: `Go decision: ${resolved.decision.answer}`,
						});
					}
				}
			}
		} finally {
			dialogOpen = false;
			syncWidget();
			syncStatus();
		}
	}

	/** Hands completed goal results directly back to the coordinator once all workers in that goal finish. */
	function handleWorkerFinished(worker: WorkerRecord, ctx: ExtensionContext) {
		const goal = board.getGoal(worker.goalId);
		if (!goal) return;

		if (worker.status === "error") {
			const errMsg = worker.error ?? "Unknown error.";
			ctx.ui.notify(`Worker #${worker.id} (${worker.title}) failed: ${truncate(errMsg, 140)}`, "error");
			appendCard({
				kind: "error",
				goalId: goal.id,
				workerId: worker.id,
				role: worker.role,
				title: worker.title,
				body: errMsg,
			});
		} else if (worker.status === "stopped") {
			appendCard({
				kind: "stopped",
				goalId: goal.id,
				workerId: worker.id,
				role: worker.role,
				title: worker.title,
				body: "Stopped by user.",
			});
		}

		// Wait until every active worker in this goal has finished so coordinator gets one clean handoff
		if (board.activeWorkersForGoal(goal.id).length > 0) return;

		const newlyFinished = board.unhandedFinishedWorkersForGoal(goal.id);
		if (newlyFinished.length === 0) return;
		if (board.startGoalCheck(goal, newlyFinished, enabled)) {
			launchWorker(ctx, {
				goalId: goal.id,
				phase: "verifying",
				role: "advisor",
				title: "Independent goal check",
				task: `Verify the delivery against approved tasks. Do not edit files.\n${newlyFinished.map(w => w.task).join("\n")}\n${formatGoalHandoff(goal, newlyFinished, board)}`,
			});
			return;
		}
		board.markWorkersHandedOff(newlyFinished);

		const handoffText = formatGoalHandoff(goal, newlyFinished, board);
		logger.log("goal_handoff", { goalId: goal.id, phase: goal.phase, handoffText });

		if (goal.phase === "executing" || goal.phase === "verifying") {
			board.setGoalPhase(goal.id, "done");
		}

		if (enabled) {
			pi.sendMessage(
				{
					customType: "simultan-handoff",
					content: handoffText,
					display: false,
				},
				{ triggerTurn: true, deliverAs: "followUp" },
			);
		} else {
			ctx.ui.notify(`Goal ${goal.id} (${goal.title}) finished.`, "info");
		}
	}

	function handleGoDecision(
		ctx: ExtensionContext,
		goalId: number,
		findings: string[],
		proposedSteps: ProposedStep[],
		choice: GoDecision,
	) {
		const goal = board.getGoal(goalId);
		if (!goal) return;

		if (choice.action === "cancel") {
			board.setGoalPhase(goal.id, "done", "Cancelled before code changes.");
			ctx.ui.notify(`Goal ${goal.id} cancelled before code changes.`, "info");
			return;
		}

		if (choice.action === "explore_more") {
			board.setGoalPhase(goal.id, "explore");
			launchWorker(ctx, {
				goalId: goal.id,
				phase: "explore",
				role: "scout",
				title: truncate(choice.instruction, 40),
				task: `Follow up exploration for Goal ${goal.id} (${goal.title}):\n${choice.instruction}`,
			});
			return;
		}

		const findingsCtx = findings.map((f) => `- ${f}`).join("\n");

		if (choice.action === "adjust") {
			board.setGoalPhase(goal.id, "executing");
			launchWorker(ctx, {
				goalId: goal.id,
				phase: "executing",
				role: "worker",
				title: goal.title,
				task: `${goal.objective}\n\nExploration findings:\n${findingsCtx}\n\nDirector adjustment:\n${choice.instruction}`,
			});
			return;
		}

		// choice.action === "run"
		goal.needsGoalCheck = choice.withGoalCheck;
		board.setGoalPhase(goal.id, "executing");
		for (const step of proposedSteps) {
			launchWorker(ctx, {
				goalId: goal.id,
				phase: "executing",
				role: step.role,
				title: step.title,
				task: `${step.task}\n\nRelevant exploration findings:\n${findingsCtx}`,
			});
		}
	}

	// Register the 6 lightweight coordinator tools (inactive when simultan is OFF)
	pi.registerTool({
		name: "dispatch_worker",
		label: "Dispatch Worker",
		description:
			"Launch a non-blocking background subagent (scout, worker, or advisor) immediately and return control to chat.",
		defaultActive: false,
		parameters: Type.Object({
			role: Type.String({
				enum: ["scout", "worker", "advisor"],
				description: "scout = fast read-only recon; worker = balanced code edits/tests; advisor = thorough read-only review/analysis",
			}),
			title: Type.String({ description: "Short 3-6 word title shown in the bar above input" }),
			task: Type.String({ description: "Clear, self-contained task description for the subagent" }),
			phase: Type.Optional(
				Type.String({
					enum: ["explore", "execute", "verifying"],
					description: "explore = read-only exploration before Go-dialog; execute = direct work; verifying = advisor goal check",
				}),
			),
			goalId: Type.Optional(Type.Number({ description: "Attach to an existing active (not done) Goal ID if part of an ongoing goal" })),
			goalTitle: Type.Optional(
				Type.String({
					description: "Shared goal title — use the exact same goalTitle across parallel workers for one request so they hand off together",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const role = params.role as RoleName;
			const phase: GoalPhase = params.phase === "explore"
				? "explore"
				: params.phase === "verifying"
					? "verifying"
					: "executing";

			const { goalId, worker } = launchWorker(ctx, {
				goalId: params.goalId,
				goalTitle: params.goalTitle ?? params.title,
				goalObjective: params.task,
				phase,
				role,
				title: params.title,
				task: params.task,
			});

			return {
				content: [
					{
						type: "text",
						text: `Started #${worker.id} (${role}) under Goal ${goalId} [${phaseLabel(phase)}]: "${worker.title}". Running asynchronously in background.`,
					},
				],
				details: { goalId, workerId: worker.id, role, phase, title: worker.title },
			};
		},
		renderCall(args, theme) {
			const role = (args.role as RoleName) ?? "worker";
			const icon = ROLE_DEFINITIONS[role]?.icon ?? "🛠";
			const p: GoalPhase = args.phase === "explore" ? "explore" : args.phase === "verifying" ? "verifying" : "executing";
			return new Text(
				`${theme.fg("accent", "▶")} ${theme.fg("dim", `${icon} ${role}`)} ${theme.fg("text", truncate(String(args.title ?? ""), 52))} ${theme.fg("muted", `[${phaseLabel(p)}]`)}`,
				0,
				0,
			);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { workerId?: number; goalId?: number } | undefined;
			const label = d?.workerId ? `Started #${d.workerId} (Goal ${d.goalId}) in background` : "Started in background";
			return new Text(theme.fg("dim", label), 0, 0);
		},
	});

	pi.registerTool({
		name: "request_go",
		label: "Request Go",
		description:
			"Present a dedicated Go-decision dialog to the user after exploration before starting code edits. Non-blocking: queues the dialog and returns immediately.",
		defaultActive: false,
		parameters: Type.Object({
			goalId: Type.Number({ description: "Goal ID ready for a Go-decision" }),
			findings: Type.Array(Type.String(), { description: "2-4 concise evidence-based findings with file paths" }),
			pushback: Type.Optional(
				Type.String({ description: "Optional short note ONLY when code evidence shows a wrong assumption, reuse, or simpler solution" }),
			),
			proposedSteps: Type.Array(
				Type.Object({
					role: Type.String({ enum: ["scout", "worker", "advisor"] }),
					title: Type.String({ description: "Short 3-6 word title" }),
					task: Type.String({ description: "Clear task instruction citing exact files" }),
				}),
				{ description: "Proposed implementation steps (default to 1 worker when editing the same files)" },
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const goal = board.getGoal(params.goalId);
			if (!goal) {
				return { content: [{ type: "text", text: `Goal ${params.goalId} not found.` }], details: {} };
			}

			const steps: ProposedStep[] = params.proposedSteps.map((s) => ({
				role: s.role as RoleName,
				title: s.title,
				task: s.task,
			}));

			board.enqueueGoDialog({
				goalId: goal.id,
				findings: params.findings,
				pushback: params.pushback,
				proposedSteps: steps,
				resolve: (choice) => handleGoDecision(ctx, goal.id, params.findings, steps, choice),
			});

			// Dialog opens cleanly on agent_settled so it does not collide with streaming chat text.
			return {
				content: [
					{
						type: "text",
						text: `Go-dialog queued for Goal ${goal.id} ("${goal.title}"). It will open when your turn ends (or via Ctrl+Q). Reply with at most one short line — do not repeat findings or options already shown in the dialog.`,
					},
				],
				details: { goalId: goal.id, title: goal.title, stepCount: steps.length },
			};
		},
		renderCall(args, theme) {
			const n = Array.isArray(args.proposedSteps) ? args.proposedSteps.length : 0;
			return new Text(
				`${theme.fg("accent", "🚦")} ${theme.fg("text", `Go decision for Goal ${args.goalId}`)} ${theme.fg("muted", `(${n} ${n === 1 ? "step" : "steps"})`)}`,
				0,
				0,
			);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { goalId?: number; title?: string } | undefined;
			const msg = d?.goalId ? "Ready in dialog (Ctrl+Q if typing)" : "Goal not found";
			return new Text(theme.fg("dim", msg), 0, 0);
		},
	});

	pi.registerTool({
		name: "steer_worker",
		label: "Steer Worker",
		description:
			"Send a new instruction, correction, or extra context directly to a running worker without waiting for it to finish.",
		defaultActive: false,
		parameters: Type.Object({
			workerId: Type.Number({ description: "Numeric ID of the active worker (e.g. 1, 2)" }),
			message: Type.String({ description: "Clear instruction or context to inject into the running worker" }),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const target = board.getWorker(params.workerId);
			if (!target || !target.steer) {
				return {
					content: [{ type: "text", text: `Worker #${params.workerId} is not currently running.` }],
					details: {},
				};
			}

			await target.steer(params.message);

			return {
				content: [
					{
						type: "text",
						text: `Steered #${target.id} (${target.role}: "${target.title}") immediately.`,
					},
				],
				details: { workerId: target.id, title: target.title },
			};
		},
		renderCall(args, theme) {
			return new Text(
				`${theme.fg("accent", `↪ #${args.workerId}`)} ${theme.fg("muted", truncate(String(args.message ?? ""), 72))}`,
				0,
				0,
			);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { workerId?: number; title?: string } | undefined;
			const msg = d?.workerId ? `Sent directly to #${d.workerId} ("${d.title ?? ""}")` : "Worker is no longer running";
			return new Text(theme.fg("dim", msg), 0, 0);
		},
	});

	pi.registerTool({
		name: "stop_worker",
		label: "Stop Worker",
		description: "Abort a currently running background worker.",
		defaultActive: false,
		parameters: Type.Object({
			workerId: Type.Number({ description: "Numeric ID of the worker to stop" }),
		}),
		async execute(_toolCallId, params) {
			const target = board.getWorker(params.workerId);
			if (!target || !target.abort) {
				return {
					content: [{ type: "text", text: `Worker #${params.workerId} is not currently active.` }],
					details: {},
				};
			}

			await target.abort();
			return {
				content: [{ type: "text", text: `Stopped #${target.id} (${target.title}).` }],
				details: { workerId: target.id, title: target.title },
			};
		},
		renderCall(args, theme) {
			return new Text(`${theme.fg("warning", "■")} ${theme.fg("text", `Stopping #${args.workerId}`)}`, 0, 0);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { workerId?: number; title?: string } | undefined;
			const msg = d?.workerId ? `Stopped #${d.workerId} ("${d.title ?? ""}")` : "Not active";
			return new Text(theme.fg("dim", msg), 0, 0);
		},
	});

	pi.registerTool({
		name: "request_decision",
		label: "Request Decision",
		description:
			"Present a unified 3-part executive decision dialog (why → options with upside/downside → recommendation) to the director. Non-blocking: queues the dialog and feeds the director's choice back to you.",
		defaultActive: false,
		parameters: Type.Object({
			title: Type.String({ description: "Short, clear headline for the decision in the user's language" }),
			why: Type.String({
				description: "2–3 connected plain-language sentences on why a decision is needed now and what is at stake (including key caveats)",
			}),
			options: Type.Array(
				Type.Object({
					label: Type.String({ description: "Short option label (e.g. 'A. Keep change')" }),
					description: Type.String({ description: "Concrete upside + downside/risk in plain language" }),
				}),
				{ minItems: 2, description: "2–4 genuinely different choices (include 'do nothing' when relevant)" },
			),
			recommendation: Type.String({
				description: "1 concise sentence stating which option you recommend and the decisive reason",
			}),
			goalId: Type.Optional(Type.Number({ description: "Optional related Goal ID" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const goalId = params.goalId ?? 0;
			board.enqueueDecisionDialog({
				goalId,
				title: params.title,
				why: params.why,
				options: params.options,
				recommendation: params.recommendation,
				resolve: (answer) => {
					if (!enabled) return;
					const msg = [
						`[Simultan decision] ${params.title}${goalId > 0 ? ` (Goal ${goalId})` : ""}`,
						`Director chose: ${answer}`,
					].join("\n");
					pi.sendMessage(
						{
							customType: "simultan-decision",
							content: msg,
							display: false,
						},
						{ triggerTurn: true, deliverAs: "followUp" },
					);
				},
			});

			return {
				content: [
					{
						type: "text",
						text: `Decision dialog queued ("${params.title}"). It will open when your turn ends (or via Ctrl+Q). Do not call present_brief or repeat the explanation/options in chat.`,
					},
				],
				details: { title: params.title, optionCount: params.options.length },
			};
		},
		renderCall() {
			return new Text("", 0, 0);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { title?: string } | undefined;
			return new Text(theme.fg("border", `◆ ${d?.title ?? "Decision needed"} · Ctrl+Q`), 0, 0);
		},
	});

	pi.registerTool({
		name: "reply_question",
		label: "Reply Question",
		description:
			"Handle a pending question from a worker: either answer routine/already-decided questions directly as assistant, or escalate real product/architecture decisions to the director's dialog using the 3-part format (why, options, recommendation).",
		defaultActive: false,
		parameters: Type.Object({
			workerId: Type.Number({ description: "Numeric ID of the waiting worker" }),
			action: Type.String({
				enum: ["answer", "escalate"],
				description: "answer = resolve directly as assistant; escalate = lift to the human director's dialog",
			}),
			answer: Type.Optional(
				Type.String({ description: "Direct answer to send back to the worker (required when action is 'answer')" }),
			),
			why: Type.Optional(
				Type.String({
					description: "When escalating: 2–3 plain-language sentences rewriting why a decision is needed and what is at stake",
				}),
			),
			options: Type.Optional(
				Type.Array(
					Type.Object({
						label: Type.String({ description: "Short option label" }),
						description: Type.Optional(Type.String({ description: "Concrete upside + downside" })),
					}),
					{ description: "When escalating: optional rewritten options with clear tradeoffs" },
				),
			),
			recommendation: Type.Optional(
				Type.String({ description: "When escalating: 1 concise sentence stating what you recommend and why" }),
			),
			note: Type.Optional(
				Type.String({ description: "Legacy short assistant note when escalating (prefer why + recommendation)" }),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const pending = board.getAssistantQuestion(params.workerId);
			if (!pending) {
				return {
					content: [{ type: "text", text: `No pending assistant question for worker #${params.workerId}.` }],
					details: {},
				};
			}

			if (params.action === "answer") {
				const ans = params.answer?.trim();
				if (!ans) {
					return {
						content: [{ type: "text", text: "Provide a non-empty 'answer' when action is 'answer', or use action 'escalate'." }],
						details: {},
					};
				}
				const resolved = board.answerAssistantQuestion(params.workerId, ans);
				logger.log("question_handled", {
					workerId: params.workerId,
					action: "answer",
					answer: ans,
					resolved,
				});
				return {
					content: [
						{
							type: "text",
							text: resolved
								? `Answered #${params.workerId} directly as assistant. Worker resumed.`
								: `Could not answer worker #${params.workerId}.`,
						},
					],
					details: { workerId: params.workerId, action: "answer", answer: ans },
				};
			}

			const escalated = board.escalateAssistantQuestion(params.workerId, {
				why: params.why,
				options: params.options,
				recommendation: params.recommendation,
				note: params.note,
			});
			logger.log("question_handled", {
				workerId: params.workerId,
				action: "escalate",
				why: params.why,
				recommendation: params.recommendation,
				note: params.note,
				escalated,
			});
			// Dialog opens cleanly on agent_settled so it does not collide with streaming chat text.
			return {
				content: [
					{
						type: "text",
						text: escalated
							? `Escalated #${params.workerId}'s question to the director's dialog (opens when your turn ends or via Ctrl+Q). Do not call present_brief or repeat the question/options in chat.`
							: `Could not escalate worker #${params.workerId}.`,
					},
				],
				details: { workerId: params.workerId, action: "escalate" },
			};
		},
		renderCall() {
			return new Text("", 0, 0);
		},
		renderResult(result, { expanded }, theme) {
			const d = result.details as { workerId?: number; action?: string; answer?: string } | undefined;
			if (d?.action === "answer") {
				return new Text(expanded ? `Assistant → #${d.workerId}: ${d.answer}` : "", 0, 0);
			}
			if (d?.action === "escalate") {
				return new Text(theme.fg("border", `◆ #${d.workerId} needs your choice · Ctrl+Q`), 0, 0);
			}
			const first = result.content[0];
			return new Text(theme.fg("error", first?.type === "text" ? first.text : "Reply was not sent."), 0, 0);
		},
	});

	pi.registerTool({
		name: "present_brief",
		label: "Present Brief",
		description:
			"Present a framed delivery card in chat (kind='done', green frame) when work is complete and no decision is needed. For open choices, use request_decision instead.",
		defaultActive: false,
		parameters: Type.Object({
			kind: Type.String({
				enum: ["done", "decision"],
				description: "done = green delivery frame (finished, no decision needed); decision = blue decision frame (requires director choice)",
			}),
			title: Type.String({ description: "Short, clear headline in the user's language" }),
			summary: Type.String({ description: "1–2 concise sentences: essence/outcome (done) or what/why (decision)" }),
			items: Type.Optional(
				Type.Array(Type.String(), {
					description: "Short bullets: verified outcomes/files (done) or concrete options A/B/… (decision)",
				}),
			),
			footer: Type.Optional(
				Type.String({
					description: "1 short line: explicit 'no decision needed' / unchecked risk (done) or clear recommendation (decision)",
				}),
			),
			goalId: Type.Optional(Type.Number({ description: "Optional related Goal ID" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			lastCtx = ctx;
			const kind = params.kind === "decision" ? "action_needed" : "delivery";
			const lines: string[] = [params.summary.trim()];
			if (params.items && params.items.length > 0) {
				lines.push("");
				for (const item of params.items) {
					const clean = item.trim();
					if (clean) lines.push(`• ${clean}`);
				}
			}
			if (params.footer?.trim()) {
				lines.push("");
				lines.push(params.footer.trim());
			}
			const body = lines.join("\n").trim();

			appendCard({
				kind,
				goalId: params.goalId ?? 0,
				title: params.title.trim(),
				body,
			});
			logger.log("brief_presented", {
				kind: params.kind,
				goalId: params.goalId ?? 0,
				title: params.title.trim(),
				body,
			});

			return {
				content: [
					{
						type: "text",
						text: "Framed brief displayed to the director. Do not repeat its contents in chat.",
					},
				],
				details: { kind: params.kind },
			};
		},
		renderCall() {
			return new Text("", 0, 0);
		},
		renderResult() {
			return new Text("", 0, 0);
		},
	});

	pi.registerTool({
		name: "team_status",
		label: "Team Status",
		description: "Get the current snapshot of all active goals, workers, touched files, and director decisions.",
		defaultActive: false,
		parameters: Type.Object({}),
		async execute() {
			return {
				content: [{ type: "text", text: board.formatTeamSnapshot() }],
				details: { activeCount: board.activeWorkers().length },
			};
		},
		renderCall(_args, theme) {
			return new Text(theme.fg("dim", "◎ Checking team status"), 0, 0);
		},
		renderResult(result, { expanded }, theme) {
			const d = result.details as { activeCount?: number } | undefined;
			if (!expanded) {
				const count = d?.activeCount ?? 0;
				return new Text(theme.fg("dim", `${count} active ${count === 1 ? "worker" : "workers"} (Ctrl+O for details)`), 0, 0);
			}
			const first = result.content?.[0];
			const txt = first && "text" in first ? first.text : "";
			return new Text(theme.fg("muted", txt), 0, 0);
		},
	});

	// Render compact cards in chat for deliveries (green), decisions needed (blue), steers, and errors
	pi.registerEntryRenderer<CardEntryData>(CARD_ENTRY_TYPE, (entry, { expanded }, theme) => {
		const data = entry.data;
		if (!data) return new Text("", 0, 0);

		if (data.kind === "delivery") {
			return createFramedCard(`✓ ${data.title}`, data.body, "success", "toolSuccessBg", theme);
		}
		if (data.kind === "action_needed") {
			return createFramedCard(`◆ ${data.title}`, data.body, "border", "selectedBg", theme);
		}

		const icon = data.role ? `${ROLE_DEFINITIONS[data.role]?.icon ?? ""} ${data.role} ` : "";
		const box = new Box(1, 0, (text) => theme.bg("customMessageBg", text));

		let header: string;
		if (data.kind === "steer") {
			header = `${theme.fg("accent", `↪ #${data.workerId}`)} ${theme.fg("muted", `message to ${icon}"${data.title}"`)}`;
		} else if (data.kind === "decision") {
			header = `${theme.fg("warning", "⚖")} ${theme.fg("muted", data.title)}`;
		} else if (data.kind === "error") {
			header = `${theme.fg("error", `✗ #${data.workerId}`)} ${theme.fg("dim", icon)}${theme.fg("error", data.title)}`;
		} else if (data.kind === "stopped") {
			header = `${theme.fg("dim", `■ #${data.workerId}`)} ${theme.fg("dim", `${icon}${data.title} (stopped)`)}`;
		} else {
			header = `${theme.fg("accent", `▶ #${data.workerId}`)} ${theme.fg("dim", icon)}${theme.fg("text", data.title)}`;
		}

		box.addChild(new Text(header, 0, 0));

		if (data.kind === "steer" || data.kind === "decision" || data.kind === "error" || expanded) {
			const maxLen = data.kind === "steer" && !expanded ? 160 : 900;
			const preview = !expanded && data.body.length > maxLen
				? `${data.body.slice(0, maxLen)}…\n(Ctrl+O to expand)`
				: data.body;
			box.addChild(new Text(theme.fg("muted", preview), 0, 0));
		}

		return box;
	});

	// Inject coordinator instructions + live team state cleanly via systemPromptOptions.sections
	pi.on("before_agent_start", async (event, ctx) => {
		lastCtx = ctx;
		if (!enabled) return;

		const snapshot = board.formatTeamSnapshot();
		const section = `${COORDINATOR_INSTRUCTIONS}\n\n## Live Team State\n${snapshot}`;
		if (event.systemPromptOptions?.sections) {
			event.systemPromptOptions.sections["simultan_coordinator"] = section;
		} else {
			return { systemPrompt: `${event.systemPrompt}\n\n${section}` };
		}
	});

	// Full I/O logging hooks for coordinator messages & tools (no-op when logging is off)
	pi.on("message_end", async (event: any) => {
		if (!logger.isEnabled() || !event?.message) return;
		logger.log("coordinator_message", {
			role: event.message.role,
			content: event.message.content,
		});
	});

	pi.on("tool_execution_start", async (event: any) => {
		if (!logger.isEnabled()) return;
		logger.log("coordinator_tool_start", {
			toolName: event?.toolName,
			args: event?.args,
		});
	});

	pi.on("tool_execution_end", async (event: any) => {
		if (!logger.isEnabled()) return;
		logger.log("coordinator_tool_end", {
			toolName: event?.toolName,
			isError: Boolean(event?.isError),
			result: event?.result,
		});
	});

	// Instant 0ms power-user shortcuts; normal messages go straight to coordinator in chat
	pi.on("input", async (event, ctx) => {
		lastCtx = ctx;
		logger.log("user_input", { source: event.source, text: event.text, simultanEnabled: enabled });
		if (!enabled || event.source !== "interactive") return { action: "continue" };

		const shortcut = parseQuickShortcut(event.text, board);
		if (!shortcut) return { action: "continue" };

		if (shortcut.action === "steer") {
			const target = board.getWorker(shortcut.workerId);
			if (target?.steer) {
				void target.steer(shortcut.message);
				appendCard({
					kind: "steer",
					goalId: target.goalId,
					workerId: target.id,
					role: target.role,
					title: target.title,
					body: shortcut.message,
				});
				return { action: "handled" };
			}
			return { action: "continue" };
		}

		const { worker } = launchWorker(ctx, {
			phase: "executing",
			role: shortcut.role,
			title: shortcut.title,
			task: shortcut.task,
		});
		appendCard({
			kind: "spawn",
			goalId: worker.goalId,
			workerId: worker.id,
			role: worker.role,
			title: worker.title,
			body: worker.task,
		});
		return { action: "handled" };
	});

	// Safety net: escalate any unanswered assistant questions so no worker can hang, then open dialog if editor is empty
	pi.on("agent_settled", async (_event, ctx) => {
		lastCtx = ctx;
		for (const q of board.pendingAssistantQuestions()) {
			board.escalateAssistantQuestion(q.workerId);
		}
		if (board.pendingDialogCount() > 0) {
			void maybeOpenDialog(ctx, false);
		}
	});

	pi.on("session_start", async (_event, ctx) => {
		lastCtx = ctx;
		config = loadSimultanConfig(ctx.cwd, getAgentDir());
		enabled = config.enabledByDefault;
		logger = new SessionLogger(getAgentDir(), ctx.cwd, config.logging);

		for (const entry of ctx.sessionManager.getEntries()) {
			if (entry.type === "custom" && entry.customType === MODE_ENTRY_TYPE) {
				const val = (entry.data as { enabled?: boolean } | undefined)?.enabled;
				if (typeof val === "boolean") enabled = val;
			}
		}

		logger.log("session_start", { cwd: ctx.cwd, enabled, roles: config.roles });
		applyToolLoadout(enabled);
		syncStatus(ctx);
		syncWidget(ctx);
	});

	pi.on("session_shutdown", async () => {
		logger.log("session_shutdown", { activeWorkers: board.activeWorkers().length });
		if (tickTimer) {
			clearInterval(tickTimer);
			tickTimer = null;
		}
		await Promise.allSettled(board.activeWorkers().map((w) => w.abort?.()));
	});

	pi.registerShortcut("ctrl+q", {
		description: "Open next pending question or Go decision",
		handler: async (ctx) => {
			lastCtx = ctx;
			if (board.pendingDialogCount() === 0) {
				ctx.ui.notify("No pending questions or decisions.", "info");
				return;
			}
			await maybeOpenDialog(ctx, true);
		},
	});

	pi.registerCommand("simultan", {
		description: "Control simultan live: /simultan [on|off|status|clear|log on|off|note <text>]",
		getArgumentCompletions: (prefix) => {
			const opts = ["on", "off", "status", "clear", "log on", "log off", "note"].filter((v) =>
				v.startsWith(prefix.trim()),
			);
			return opts.length ? opts.map((value) => ({ value, label: value })) : null;
		},
		handler: async (args, ctx) => {
			lastCtx = ctx;
			const raw = args.trim();
			const cmd = raw.toLowerCase();

			if (cmd === "status") {
				const active = board.activeWorkers().length;
				const waiting = board.pendingDialogCount();
				const logState = logger.isEnabled() ? "ON" : "OFF";
				ctx.ui.notify(
					`Simultan: ${enabled ? "ON" : "OFF"} · ${active} active · ${waiting} waiting · log: ${logState}`,
					"info",
				);
				return;
			}

			if (cmd === "log" || cmd.startsWith("log ")) {
				const sub = cmd.slice(3).trim();
				if (sub === "on") {
					logger.setEnabled(true);
					ctx.ui.notify(`Simultan logging ON → ${logger.getFilePath() ?? "~/.pi/agent/simultan-logs/"}`, "info");
				} else if (sub === "off") {
					logger.setEnabled(false);
					ctx.ui.notify("Simultan logging OFF.", "info");
				} else {
					const loc = logger.getFilePath() ? ` (${logger.getFilePath()})` : "";
					ctx.ui.notify(`Simultan logging: ${logger.isEnabled() ? "ON" : "OFF"}${loc}`, "info");
				}
				return;
			}

			if (cmd === "note" || cmd.startsWith("note ")) {
				const noteText = raw.slice(4).trim();
				if (!noteText) {
					ctx.ui.notify("Usage: /simultan note <what felt noisy or off>", "info");
					return;
				}
				if (!logger.isEnabled()) {
					ctx.ui.notify("Logging is OFF — run /simultan log on first to record notes.", "warning");
					return;
				}
				logger.log("user_note", {
					text: noteText,
					activeWorkers: board.activeWorkers().map((w) => ({ id: w.id, role: w.role, status: w.status, title: w.title })),
					pendingDialogs: board.pendingDialogCount(),
				});
				ctx.ui.notify("Note saved to simultan log.", "info");
				return;
			}

			if (cmd === "clear") {
				const removed = board.clearFinished();
				ctx.ui.notify(
					removed > 0
						? `Cleared ${removed} finished ${removed === 1 ? "worker" : "workers"}.`
						: "No finished workers to clear.",
					"info",
				);
				return;
			}

			enabled = cmd === "on" ? true : cmd === "off" ? false : !enabled;
			logger.log("mode_changed", { enabled });
			if (!enabled) {
				for (const q of board.pendingAssistantQuestions()) {
					board.escalateAssistantQuestion(q.workerId);
				}
			}
			pi.appendEntry(MODE_ENTRY_TYPE, { enabled });
			applyToolLoadout(enabled);
			syncStatus(ctx);
			syncWidget(ctx);
			if (!enabled && board.pendingDialogCount() > 0) {
				void maybeOpenDialog(ctx, false);
			}
			ctx.ui.notify(
				enabled
					? "Simultan ON — chat is coordinator, workers run in parallel in the background."
					: "Simultan OFF — standard Pi tools restored immediately.",
				"info",
			);
		},
	});

	pi.registerCommand("q", {
		description: "Open next pending question or Go decision",
		handler: async (_args, ctx) => {
			lastCtx = ctx;
			if (board.pendingDialogCount() === 0) {
				ctx.ui.notify("No pending questions or decisions.", "info");
				return;
			}
			await maybeOpenDialog(ctx, true);
		},
	});

	pi.registerCommand("stop", {
		description: "Stop a worker (/stop 2) or all (/stop all)",
		handler: async (args, ctx) => {
			lastCtx = ctx;
			const target = args.trim().toLowerCase();
			if (!target || target === "all") {
				const active = board.activeWorkers();
				if (active.length === 0) {
					ctx.ui.notify("No active workers to stop.", "info");
					return;
				}
				await Promise.allSettled(active.map((w) => w.abort?.()));
				ctx.ui.notify(`Stopped ${active.length} ${active.length === 1 ? "worker" : "workers"}.`, "info");
				return;
			}

			const id = Number(target.replace(/^#/, ""));
			const w = board.getWorker(id);
			if (!w || !w.abort) {
				ctx.ui.notify(`No active worker #${target} found.`, "warning");
				return;
			}
			await w.abort();
			ctx.ui.notify(`Stopped #${w.id} (${w.title}).`, "info");
		},
	});

	pi.registerCommand("team", {
		description: "Show current overview of goals, workers, and decisions",
		handler: async (_args, ctx) => {
			lastCtx = ctx;
			ctx.ui.notify(board.formatTeamSnapshot(), "info");
		},
	});
}
