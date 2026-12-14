import {
	defineTool,
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import {
	Box,
	Text,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { BackgroundCoordinator } from "./src/background-coordinator.ts";
import {
	buildCoordinatorTools,
	COORDINATOR_INSTRUCTIONS,
	loadSimultanConfig,
	ROLE_DEFINITIONS,
	type RoleName,
	SIMULTAN_TOOLS,
	type SimultanConfig,
} from "./src/config.ts";
import { showSimultanDialog } from "./src/dialog.ts";
import { stopWorkers } from "./src/worker-lifecycle.ts";
import { SessionLogger } from "./src/logger.ts";
import {
	detectCheckInReason,
	formatSteerStatus,
	takeSilentToolAlert,
	formatAssistantQuestion,
	formatCompactTokens,
	formatElapsed,
	formatGoalBrief,
	formatGoalHandoff,
	formatWorkerCheckIn,
	type GoalPhase,
	type GoDecision,
	parseQuickShortcut,
	phaseLabel,
	type ProposedStep,
	reviewResult,
	type ReviewResult,
	shouldDirectSteerCheckIn,
	splitGoSteps,
	TeamBoard,
	truncate,
	type WorkerRecord,
	workerStatusLabel,
} from "./src/team-board.ts";
import {
	createBackgroundCoordinatorSession,
	evaluateWorkerCheckIn,
	spawnWorker,
	type WorkerQuestionRequest,
} from "./src/worker-runner.ts";

const STATUS_KEY = "simultan";
const WIDGET_KEY = "simultan-workers";
const CARD_ENTRY_TYPE = "simultan-card";
const MODE_ENTRY_TYPE = "simultan-mode";

const SIMULTAN_TOOL_SET = new Set<string>(SIMULTAN_TOOLS);

interface CardEntryData {
	kind: "spawn" | "steer" | "decision" | "summary" | "error" | "stopped";
	goalId: number;
	workerId?: number;
	role?: RoleName;
	review?: ReviewResult;
	title: string;
	body: string;
	timestamp: number;
}

export default function simultanExtension(pi: ExtensionAPI) {
	const board = new TeamBoard();
	let config: SimultanConfig = loadSimultanConfig(process.cwd(), getAgentDir());
	let enabled = config.enabledByDefault;
	let logger = new SessionLogger(getAgentDir(), process.cwd(), config.logging);
	let toolsBeforeSimultan: string[] | null = null;
	let lastCtx: ExtensionContext | null = null;
	let lastStatus: string | undefined | null = null;
	let dialogOpen = false;
	let tickTimer: ReturnType<typeof setInterval> | null = null;
	let orchestrationTools: ToolDefinition<any, any, any>[] = [];
	const recentDirectorContext: string[] = [];

	function rememberDirectorNote(note: string) {
		const cleaned = note.replace(/\s+/g, " ").trim();
		if (!cleaned) return;
		recentDirectorContext.push(truncate(cleaned, 220));
		if (recentDirectorContext.length > 5) {
			recentDirectorContext.shift();
		}
	}

	function rememberUiCtx(ctx?: ExtensionContext | null): ExtensionContext | null {
		if (ctx && (ctx.hasUI || !lastCtx)) {
			lastCtx = ctx;
		}
		return lastCtx ?? ctx ?? null;
	}

	const bgCoordinator = new BackgroundCoordinator({
		pi,
		board,
		createSession: async () => {
			if (!lastCtx) return null;
			return createBackgroundCoordinatorSession({ ctx: lastCtx, tools: orchestrationTools });
		},
		getDirectorContext: () => recentDirectorContext.map((n) => `- ${n}`).join("\n"),
		onSummary: (event, summary) => {
			const goal = board.getGoal(event.goalId);
			const title = goal?.title ?? event.title ?? "Background update";
			appendCard({
				kind: "summary",
				goalId: event.goalId,
				review: event.review,
				title,
				body: summary,
			});
			pi.sendMessage(
				{
					customType: "simultan-bg-summary",
					content: `[Simultan summary] Goal ${event.goalId} ("${title}")${event.review ? ` · Independent check: ${event.review}` : ""}\n\n${summary}`,
					display: false,
				},
				{ triggerTurn: false, deliverAs: "nextTurn" },
			);
		},
		onError: (event, message) => {
			lastCtx?.ui?.notify(`Coordinator error (Goal ${event.goalId}): ${truncate(message, 120)}`, "error");
			appendCard({
				kind: "error",
				goalId: event.goalId,
				title: event.title ?? "Background coordinator",
				body: message,
			});
		},
		onStateChange: () => {
			syncWidget();
			syncStatus();
		},
		onSettled: () => {
			if (enabled && lastCtx?.isIdle() && board.peekAutoDialog()) {
				void maybeOpenDialog(lastCtx, false);
			}
		},
		onLog: (type, data) => logger.log(type, data),
	});

	function applyToolLoadout(isEnabled: boolean) {
		const current = pi.getActiveTools();
		if (isEnabled) {
			if (!toolsBeforeSimultan) {
				toolsBeforeSimultan = current.filter((t) => !SIMULTAN_TOOL_SET.has(t));
			}
			pi.setActiveTools(buildCoordinatorTools(toolsBeforeSimultan));
			return;
		}

		if (toolsBeforeSimultan) {
			pi.setActiveTools(toolsBeforeSimultan);
		} else {
			pi.setActiveTools(current.filter((t) => !SIMULTAN_TOOL_SET.has(t)));
		}
	}

	function syncStatus(ctx?: ExtensionContext | null) {
		const c = rememberUiCtx(ctx);
		if (!c?.ui?.setStatus) return;

		let theme: ExtensionContext["ui"]["theme"];
		try {
			theme = c.ui.theme;
			if (!theme?.fg) return;
		} catch {
			return;
		}

		const activeCount = board.activeWorkers().length;
		const waitingCount = board.pendingDialogCount();
		const coordBusy = bgCoordinator.isBusy();
		const indicator = activeCount > 0 || waitingCount > 0 || coordBusy ? theme.fg("accent", "●") : theme.fg("dim", "○");
		const base = `${indicator} ⚡ ${theme.fg("muted", "simultan: ")}${theme.fg("text", "ON")}`;
		const extra = waitingCount > 0
			? ` ${theme.fg("warning", `[⏳ ${waitingCount} waiting · Ctrl+Q]`)}`
			: activeCount > 0
				? ` ${theme.fg("accent", `[${activeCount} active]`)}`
				: coordBusy
					? ` ${theme.fg("accent", "[coordinator]")}`
					: "";

		const status = enabled ? base + extra : undefined;
		if (status === lastStatus) return;
		c.ui.setStatus(STATUS_KEY, status);
		lastStatus = status;
	}

	/** Ephemeral bar above input: appears while workers run or dialogs wait, disappears cleanly when done. */
	function syncWidget(ctx?: ExtensionContext | null) {
		const c = rememberUiCtx(ctx);
		if (!c?.hasUI || !c.ui.setWidget) return;

		const visible = board.visibleBarWorkers();
		const active = board.activeWorkers();
		const waitingCount = board.pendingDialogCount();
		const coordBusy = bgCoordinator.isBusy();

		if (visible.length === 0 && waitingCount === 0 && !coordBusy) {
			c.ui.setWidget(WIDGET_KEY, undefined);
			return;
		}

		c.ui.setWidget(
			WIDGET_KEY,
			(_tui, theme) => ({
				render(width: number) {
					const lines: string[] = [];
					const safeW = Math.max(1, width);

					const activeLabel = active.length > 0 ? `${active.length} active` : "";
					const queued = bgCoordinator.pendingCount();
					const event = bgCoordinator.currentEvent();
					const communicationColor = event?.kind === "question" || event?.kind === "go-adjust"
						? "warning"
						: event?.kind === "decision" ? "success" : "accent";
					const qBadge = waitingCount > 0
						? theme.fg("warning", `⏳ ${waitingCount} waiting (Ctrl+Q)`)
						: "";
					const headerParts = [theme.fg("dim", "── simultan"), activeLabel ? theme.fg("accent", activeLabel) : "", qBadge]
						.filter(Boolean)
						.join(" · ");
					lines.push(truncateToWidth(headerParts, safeW));
					const coordDot = theme.fg(coordBusy ? communicationColor : "dim", coordBusy ? "●" : "○");
					const coordStatus = event ? `${event.kind} · Goal ${event.goalId}` : coordBusy ? "starting" : "idle";
					const coordQueue = queued > 0 ? ` · ${queued} queued` : "";
					lines.push(truncateToWidth(`  ${coordDot} ${theme.fg("muted", "coordinator")} · ${coordStatus}${coordQueue}`, safeW));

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
						const metaParts: string[] = [elapsed];
						if (w.editedFiles.size > 0) {
							metaParts.push(`${w.editedFiles.size} ${w.editedFiles.size === 1 ? "file" : "files"}`);
						} else if (w.toolCount > 0) {
							metaParts.push(`${w.toolCount} ${w.toolCount === 1 ? "step" : "steps"}`);
						}
						if (w.totalTokens && w.totalTokens > 0) {
							metaParts.push(`${formatCompactTokens(w.totalTokens)} tok`);
						}
						for (const tool of w.activeTools.values()) {
							if (tool.name === "ask_assistant" || Date.now() - tool.startedAt < 30_000) continue;
							metaParts.push(`${tool.name} ${formatElapsed(tool.startedAt)}`);
						}
						const communicating = w.steeringQueued || w.status === "waiting";
						const commDot = theme.fg(communicating ? "warning" : "dim", communicating ? "●" : "○");
						const line = `  ${commDot} ${badge} ${theme.fg("accent", `#${w.id}`)} ${theme.fg("dim", `${roleDef.icon} ${w.role.padEnd(7)}`)} ${theme.fg("text", truncate(w.title, 26))} ${theme.fg(statusColor, `· ${statusText}`)} ${theme.fg("dim", `(${metaParts.join(" · ")})`)}`;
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
		const silence = takeSilentToolAlert(worker);
		const reason = silence ?? detectCheckInReason(worker);
		if (!reason) return;
		const goal = board.getGoal(worker.goalId);
		const ctx = lastCtx;

		const escalateToCoordinator = (evaluatorNote?: string) => {
			if (!enabled || worker.status !== "running") return;
			logger.log("checkin_escalated", { workerId: worker.id, goalId: worker.goalId, reason, evaluatorNote });
			bgCoordinator.enqueue({
				kind: "checkin",
				goalId: worker.goalId,
				workerId: worker.id,
				title: worker.title,
				prompt: formatWorkerCheckIn(worker, goal, reason, evaluatorNote),
			});
		};

		logger.log("checkin_triggered", { workerId: worker.id, goalId: worker.goalId, reason });

		if (silence) {
			escalateToCoordinator("Silence alone does not prove a hang. Steering queues behind active calls; it cannot interrupt them.");
			return;
		}

		board.markCheckIn(worker.id);
		const checkInPrompt = formatWorkerCheckIn(worker, goal, reason);
		if (!ctx) {
			escalateToCoordinator();
			return;
		}

		// Evaluate silently with a low-reasoning call: steer tactical drift directly, escalate boundary/stuck/stalemate cases.
		void evaluateWorkerCheckIn({ pi, ctx, config, worker, checkInPrompt })
			.then((verdict) => {
				logger.log("checkin_evaluated", {
					workerId: worker.id,
					goalId: worker.goalId,
					action: verdict.action,
					note: verdict.note,
				});
				if (verdict.action !== "intervene") return;
				if (worker.status === "running" && worker.steer && shouldDirectSteerCheckIn(worker, reason)) {
					worker.directSteerCount = (worker.directSteerCount ?? 0) + 1;
					const note = `[Watchdog check-in] ${verdict.note}`;
					logger.log("checkin_steered", {
						workerId: worker.id,
						goalId: worker.goalId,
						reason,
						note: verdict.note,
						steerCount: worker.directSteerCount,
					});
					void worker.steer(note);
					return;
				}
				const stalePrefix = (worker.directSteerCount ?? 0) > 0
					? `Stalemate after ${worker.directSteerCount} direct steers: `
					: "";
				escalateToCoordinator(`${stalePrefix}${verdict.note}`);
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
			req.resolve("Simultan is off.");
			return;
		}
		const item = board.enqueueAssistantQuestion(req);
		if (!item) return;
		const goal = board.getGoal(item.goalId);
		bgCoordinator.enqueue({
			kind: "question",
			goalId: item.goalId,
			workerId: item.workerId,
			title: item.workerTitle,
			prompt: formatAssistantQuestion(item, goal),
		});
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
			reviseGoal?: boolean;
			constraints?: string;
			successCriteria?: string;
			phase: GoalPhase;
			role: RoleName;
			title: string;
			task: string;
		},
	): { goalId: number; worker: WorkerRecord } {
		const goal = board.ensureGoal({
			goalId: params.goalId,
			reviseGoal: params.reviseGoal,
			title: params.goalTitle ?? params.title,
			objective: params.goalObjective?.trim() || params.goalTitle?.trim() || params.task,
			constraints: params.constraints,
			successCriteria: params.successCriteria,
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
		if (!enabled) return;
		const c = ctx ?? lastCtx;
		if (!c || c.mode !== "tui" || dialogOpen) return;
		const first = force ? board.peekDialog() : board.peekAutoDialog();
		if (!first) return;
		if (!force && !isEditorEmpty(c)) return;

		dialogOpen = true;
		try {
			while (board.pendingDialogCount() > 0) {
				if (!force && !isEditorEmpty(c)) break;
				const next = force ? board.peekDialog() : board.peekAutoDialog();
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
			const reviewSteps = goal.pendingReviewSteps;
			goal.pendingReviewSteps = undefined;
			const delivery = formatGoalHandoff(goal, newlyFinished, board);
			if (reviewSteps && reviewSteps.length > 0) {
				for (const step of reviewSteps) {
					launchWorker(ctx, {
						goalId: goal.id,
						phase: "verifying",
						role: "advisor",
						title: step.title,
						task: `${step.task}\n\nDo not edit files.\n\nDelivery to verify:\n${delivery}`,
					});
				}
			} else {
				launchWorker(ctx, {
					goalId: goal.id,
					phase: "verifying",
					role: "advisor",
					title: "Independent goal check",
					task: `Verify the delivery against approved tasks. Do not edit files.\n${newlyFinished.map(w => w.task).join("\n")}\n${delivery}`,
				});
			}
			return;
		}
		board.markWorkersHandedOff(newlyFinished);

		if (newlyFinished.every(w => w.status === "stopped")) {
			board.setGoalPhase(goal.id, "done");
			return;
		}

		const handoffText = formatGoalHandoff(goal, newlyFinished, board);
		logger.log("goal_handoff", { goalId: goal.id, phase: goal.phase, handoffText });

		if (goal.phase === "executing" || goal.phase === "verifying") {
			board.setGoalPhase(goal.id, "done");
		}

		if (enabled) {
			bgCoordinator.enqueue({
				kind: "handoff",
				goalId: goal.id,
				review: reviewResult(newlyFinished),
				title: goal.title,
				prompt: handoffText,
			});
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
		if (!enabled) return;
		const goal = board.getGoal(goalId);
		if (!goal) return;

		if (choice.action === "cancel") {
			goal.pendingReviewSteps = undefined;
			goal.needsGoalCheck = false;
			board.setGoalPhase(goal.id, "done", "Cancelled before code changes.");
			ctx.ui.notify(`Goal ${goal.id} cancelled before code changes.`, "info");
			return;
		}

		if (choice.action === "explore_more") {
			goal.pendingReviewSteps = undefined;
			goal.needsGoalCheck = false;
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
			goal.pendingReviewSteps = undefined;
			goal.needsGoalCheck = false;
			board.setGoalPhase(goal.id, "explore");
			const planSummary = proposedSteps.map((s) => `- [${s.role}] ${s.title}: ${s.task}`).join("\n");
			const msg = [
				`[Simultan Go adjustment] Goal ${goal.id} ("${goal.title}")`,
				formatGoalBrief(goal),
				`Director requested plan changes before execution: ${choice.instruction}`,
				planSummary ? `Previous proposed steps:\n${planSummary}` : "",
				"Revise the plan and call request_go again before starting code edits.",
			].filter(Boolean).join("\n\n");
			bgCoordinator.enqueue({
				kind: "go-adjust",
				goalId: goal.id,
				title: goal.title,
				prompt: msg,
			});
			ctx.ui.notify(`Plan adjustment sent to background coordinator for Goal ${goal.id}.`, "info");
			return;
		}

		// choice.action === "run"
		const { execution, review } = splitGoSteps(proposedSteps);
		if (execution.length === 0) return;

		const targetPhase: GoalPhase = execution.every((step) => step.role === "advisor") ? "verifying" : "executing";
		const hasConflictingActive = board.activeWorkersForGoal(goal.id).some((w) => w.phase !== targetPhase);
		const targetGoal = hasConflictingActive
			? board.ensureGoal({
				goalId: goal.id,
				title: goal.title,
				objective: goal.objective,
				phase: targetPhase,
				needsGoalCheck: false,
			})
			: goal;
		if (hasConflictingActive) {
			goal.pendingReviewSteps = undefined;
			goal.needsGoalCheck = false;
		}

		if (targetPhase === "verifying") {
			targetGoal.pendingReviewSteps = undefined;
			targetGoal.needsGoalCheck = false;
			board.setGoalPhase(targetGoal.id, "verifying");
			for (const step of execution) {
				launchWorker(ctx, {
					goalId: targetGoal.id,
					phase: "verifying",
					role: step.role,
					title: step.title,
					task: `${step.task}\n\nRelevant exploration findings:\n${findingsCtx}`,
				});
			}
			return;
		}

		targetGoal.pendingReviewSteps = review.length > 0 ? review : undefined;
		targetGoal.needsGoalCheck = review.length === 0 && choice.withGoalCheck;
		board.setGoalPhase(targetGoal.id, "executing");
		for (const step of execution) {
			launchWorker(ctx, {
				goalId: targetGoal.id,
				phase: "executing",
				role: step.role,
				title: step.title,
				task: `${step.task}\n\nRelevant exploration findings:\n${findingsCtx}`,
			});
		}
	}

	// Register the 7 lightweight coordinator tools (shared with the background coordinator; inactive in chat when simultan is OFF)
	orchestrationTools = [
		defineTool({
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
			task: Type.String({ description: "This agent's specific contribution, not the full shared goal" }),
			goalObjective: Type.Optional(Type.String({ pattern: "\\S", description: "Shared outcome the user wants, independent of the first task" })),
			reviseGoal: Type.Optional(Type.Boolean({ description: "Only when the director explicitly changes the outcome or permissions: revise the existing goalId using goalObjective and supplied constraints/successCriteria. Omitted limits are preserved; active workers stay on their original goal." })),
			constraints: Type.Optional(Type.String({ pattern: "\\S", description: "Scope, permissions and behavior to preserve across tasks" })),
			successCriteria: Type.Optional(Type.String({ pattern: "\\S", description: "Observable checks for the combined result" })),
			phase: Type.Optional(
				Type.String({
					enum: ["explore", "execute", "verifying"],
					description: "explore = read-only exploration before Go-dialog; execute = direct work; verifying = advisor goal check",
				}),
			),
			yieldToWorkers: Type.Optional(Type.Boolean({
				description: "Defaults to true so control returns to chat immediately after this batch. Pass false only if you explicitly need another turn before workers finish.",
			})),
			goalId: Type.Optional(Type.Number({ description: "Attach to an existing active (not done) Goal ID if part of an ongoing goal" })),
			goalTitle: Type.Optional(
				Type.String({
					description: "Shared goal title — use the exact same goalTitle across parallel workers for one request so they hand off together",
				}),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const uiCtx = rememberUiCtx(ctx) ?? ctx;
			const role = params.role as RoleName;
			const phase: GoalPhase = params.phase === "explore"
				? "explore"
				: params.phase === "verifying"
					? "verifying"
					: "executing";

			if (params.reviseGoal && (!params.goalId || !params.goalObjective?.trim())) {
				throw new Error("A mandate revision requires an existing goalId and explicit goalObjective.");
			}

			if (phase === "executing") {
				const blocked = board.pendingApprovalForGoal({
					goalId: params.goalId,
					title: params.goalTitle ?? params.title,
				});
				if (blocked) {
					const waitFor = blocked.kind === "go" ? "Go approval" : "a director decision";
					throw new Error(
						`Goal ${blocked.goal.id} ("${blocked.goal.title}") requires ${waitFor} before executing. Wait for the dialog outcome or call request_go first.`,
					);
				}
			}

			const { goalId, worker } = launchWorker(uiCtx, {
				goalId: params.goalId,
				goalTitle: params.goalTitle,
				goalObjective: params.goalObjective,
				reviseGoal: params.reviseGoal,
				constraints: params.constraints,
				successCriteria: params.successCriteria,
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
				terminate: params.yieldToWorkers !== false,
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
		renderResult(result, _options, theme, context) {
			if (context.isError) {
				const message = result.content[0];
				return new Text(theme.fg("error", message?.type === "text" ? message.text : "Dispatch blocked."), 0, 0);
			}
			const d = result.details as { workerId?: number; goalId?: number } | undefined;
			const label = d?.workerId ? `Started #${d.workerId} (Goal ${d.goalId}) in background` : "Started in background";
			return new Text(theme.fg("dim", label), 0, 0);
		},
		}),
		defineTool({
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
				{ minItems: 1, description: "Proposed implementation steps (default to 1 worker when editing the same files; any advisor steps run automatically after workers finish)" },
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const uiCtx = rememberUiCtx(ctx) ?? ctx;
			const goal = board.getGoal(params.goalId);
			if (!goal) {
				return { content: [{ type: "text", text: `Goal ${params.goalId} not found.` }], details: {} };
			}
			if (params.proposedSteps.length === 0) {
				throw new Error("Provide at least one proposed step for request_go.");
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
				resolve: (choice) => handleGoDecision(uiCtx, goal.id, params.findings, steps, choice),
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
		renderResult(result, _options, theme, context) {
			if (context.isError) {
				const message = result.content[0];
				return new Text(theme.fg("error", message?.type === "text" ? message.text : "Go dialog rejected."), 0, 0);
			}
			const d = result.details as { goalId?: number; title?: string } | undefined;
			const msg = d?.goalId ? "Ready in dialog (Ctrl+Q if typing)" : "Goal not found";
			return new Text(theme.fg("dim", msg), 0, 0);
		},
		}),
		{
		name: "steer_worker",
		label: "Steer Worker",
		description:
			"Queue an instruction for a running worker after its current turn. Does not interrupt active tools.",
		defaultActive: false,
		parameters: Type.Object({
			workerId: Type.Number({ description: "Numeric ID of the active worker (e.g. 1, 2)" }),
			message: Type.String({ description: "Clear instruction or context to inject into the running worker" }),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			rememberUiCtx(ctx);
			const target = board.getWorker(params.workerId);
			if (!target || !target.steer) {
				return {
					content: [{ type: "text", text: `Worker #${params.workerId} is not currently running.` }],
					details: {},
				};
			}

			const disposition = await target.steer(params.message);
			rememberDirectorNote(`Steered #${target.id} (${target.title}): ${truncate(params.message, 120)}`);
			const status = formatSteerStatus(target, disposition);
			return {
				content: [{ type: "text", text: status }],
				details: { workerId: target.id, title: target.title, disposition },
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
			const message = result.content[0];
			return new Text(theme.fg("dim", message?.type === "text" ? message.text : ""), 0, 0);
		},
		},
		{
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
					details: {} as { workerId?: number; title?: string },
				};
			}

			if ((await stopWorkers([target])).length) throw new Error(`Could not confirm stop for #${target.id}.`);
			rememberDirectorNote(`Stopped #${target.id} (${target.title})`);
			return {
				content: [{ type: "text", text: `Stopped #${target.id} (${target.title}).` }],
				details: { workerId: target.id, title: target.title },
			};
		},
		renderCall(args, theme) {
			return new Text(`${theme.fg("warning", "■")} ${theme.fg("text", `Stopping #${args.workerId}`)}`, 0, 0);
		},
		renderResult(result, _options, theme, context) {
			const message = result.content[0];
			return new Text(theme.fg(context.isError ? "error" : "dim", message?.type === "text" ? message.text : ""), 0, 0);
		},
		},
		defineTool({
		name: "request_decision",
		label: "Request Decision",
		description:
			"Present a concise choice dialog (1-line context, 2–4 ranked options with 1-line trade-off, recommendation first) to the director. Non-blocking: queues the dialog and feeds the choice back to you.",
		defaultActive: false,
		parameters: Type.Object({
			title: Type.String({ description: "Short, clear headline for the decision in the user's language" }),
			why: Type.String({
				description: "1 short plain-language sentence stating what is at stake",
			}),
			options: Type.Array(
				Type.Object({
					label: Type.String({ description: "Short option label, ranked with recommended option first" }),
					description: Type.String({ description: "1-line trade-off (main upside and cost/risk)" }),
				}),
				{ minItems: 2, description: "2–4 genuinely different choices (include 'do nothing' when relevant)" },
			),
			recommendation: Type.String({
				description: "1 short line naming the recommended option and decisive reason",
			}),
			goalId: Type.Optional(Type.Number({ description: "Optional related Goal ID" })),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			rememberUiCtx(ctx);
			let resolvedGoalId = params.goalId && params.goalId > 0 ? params.goalId : 0;
			const item = board.enqueueDecisionDialog({
				goalId: resolvedGoalId,
				title: params.title,
				why: params.why,
				options: params.options,
				recommendation: params.recommendation,
				resolve: (answer) => {
					if (!enabled) return;
					const goal = board.getGoal(resolvedGoalId);
					const matchedOption = params.options.find((o) => o.label === answer);
					const lines = [
						`[Simultan decision] ${params.title}${resolvedGoalId > 0 ? ` (Goal ${resolvedGoalId})` : ""}`,
						...(goal ? [formatGoalBrief(goal)] : []),
						`Context: ${params.why}`,
						`Director chose: ${answer}`,
					];
					if (matchedOption?.description) {
						lines.push(`Selected option details: ${matchedOption.description}`);
					}
					bgCoordinator.enqueue({
						kind: "decision",
						goalId: resolvedGoalId,
						title: params.title,
						prompt: lines.join("\n"),
					});
				},
			});
			resolvedGoalId = item.goalId;

			return {
				content: [
					{
						type: "text",
						text: `Decision dialog queued ("${params.title}"${resolvedGoalId > 0 ? `, Goal ${resolvedGoalId}` : ""}). It will open when your turn ends (or via Ctrl+Q). Do not repeat the options in chat.`,
					},
				],
				details: { title: params.title, goalId: resolvedGoalId, optionCount: params.options.length },
			};
		},
		renderCall() {
			return new Text("", 0, 0);
		},
		renderResult(result, _options, theme) {
			const d = result.details as { title?: string } | undefined;
			return new Text(theme.fg("border", `◆ ${d?.title ?? "Decision needed"} · Ctrl+Q`), 0, 0);
		},
		}),
		{
		name: "reply_question",
		label: "Reply Question",
		description:
			"Handle a pending question from a worker: answer routine/already-decided questions directly as assistant, or escalate real product/architecture choices to the director's dialog (1-line why, 2–4 ranked options with 1-line trade-off, 1-line recommendation).",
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
					description: "When escalating: 1 short plain-language sentence stating what is at stake",
				}),
			),
			options: Type.Optional(
				Type.Array(
					Type.Object({
						label: Type.String({ description: "Short option label, ranked with recommended option first" }),
						description: Type.Optional(Type.String({ description: "1-line trade-off (main upside and cost/risk)" })),
					}),
					{ description: "When escalating: optional rewritten options with clear 1-line trade-offs" },
				),
			),
			recommendation: Type.Optional(
				Type.String({ description: "When escalating: 1 short line naming the recommended option and why" }),
			),
			note: Type.Optional(
				Type.String({ description: "Legacy short assistant note when escalating (prefer why + recommendation)" }),
			),
		}),
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			rememberUiCtx(ctx);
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
							? `Escalated #${params.workerId}'s question to the director's dialog (opens when your turn ends or via Ctrl+Q). Do not repeat the question/options in chat.`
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
		},
		{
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
		},
	];

	for (const tool of orchestrationTools) {
		pi.registerTool(tool);
	}

	// Render compact cards in chat for spawns, steers, decisions, and errors
	pi.registerEntryRenderer<CardEntryData>(CARD_ENTRY_TYPE, (entry, { expanded }, theme) => {
		const data = entry.data;
		if (!data) return new Text("", 0, 0);

		const icon = data.role ? `${ROLE_DEFINITIONS[data.role]?.icon ?? ""} ${data.role} ` : "";
		const box = new Box(1, 0, (text) => theme.bg("customMessageBg", text));

		let header: string;
		if (data.kind === "summary") {
			const goalPrefix = data.goalId > 0 ? `Goal ${data.goalId}: ` : "";
			const badge = data.review === "verified" ? theme.fg("success", "✓ Advisor: verified")
				: data.review === "unmet" ? theme.fg("error", "✗ Advisor: unmet")
				: data.review === "unverified" ? theme.fg("warning", "? Advisor: unverified")
				: theme.fg("accent", "•");
			header = `${badge} ${theme.fg("text", `${goalPrefix}${data.title}`)}`;
		} else if (data.kind === "steer") {
			header = `${theme.fg("accent", `↪ #${data.workerId}`)} ${theme.fg("muted", `message to ${icon}"${data.title}"`)}`;
		} else if (data.kind === "decision") {
			header = `${theme.fg("warning", "⚖")} ${theme.fg("muted", data.title)}`;
		} else if (data.kind === "error") {
			header = `${theme.fg("error", `✗ #${data.workerId ?? "coord"}`)} ${theme.fg("dim", icon)}${theme.fg("error", data.title)}`;
		} else if (data.kind === "stopped") {
			header = `${theme.fg("dim", `■ #${data.workerId}`)} ${theme.fg("dim", `${icon}${data.title} (stopped)`)}`;
		} else {
			header = `${theme.fg("accent", `▶ #${data.workerId}`)} ${theme.fg("dim", icon)}${theme.fg("text", data.title)}`;
		}

		box.addChild(new Text(header, 0, 0));

		if (data.kind === "summary" || data.kind === "steer" || data.kind === "decision" || data.kind === "error" || expanded) {
			const maxLen = data.kind === "summary" ? 2400 : data.kind === "steer" && !expanded ? 160 : 900;
			const preview = !expanded && data.body.length > maxLen
				? `${data.body.slice(0, maxLen)}…\n(Ctrl+O to expand)`
				: data.body;
			const bodyColor = data.kind === "summary" ? "text" : "muted";
			box.addChild(new Text(theme.fg(bodyColor, preview), 0, 0));
		}

		return box;
	});

	// Keep coordinator system prompt byte-stable across turns so the provider KV prefix cache stays warm
	pi.on("before_agent_start", async (event, ctx) => {
		lastCtx = ctx;
		if (!enabled) return;

		if (event.systemPromptOptions?.sections) {
			event.systemPromptOptions.sections["simultan_coordinator"] = COORDINATOR_INSTRUCTIONS;
		} else {
			return { systemPrompt: `${event.systemPrompt}\n\n${COORDINATOR_INSTRUCTIONS}` };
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
				const disposition = await target.steer(shortcut.message);
				rememberDirectorNote(`Steered #${target.id} (${target.title}): ${truncate(shortcut.message, 120)}`);
				appendCard({
					kind: "steer",
					goalId: target.goalId,
					workerId: target.id,
					role: target.role,
					title: target.title,
					body: `${formatSteerStatus(target, disposition)}\n${shortcut.message}`,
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
		pi.sendMessage(
			{
				customType: "simultan-shortcut",
				content: `[Simultan shortcut] Director started #${worker.id} (${worker.role}, Goal ${worker.goalId}): "${worker.title}"`,
				display: false,
			},
			{ triggerTurn: false },
		);
		return { action: "handled" };
	});

	// Safety net: escalate any unanswered assistant questions so no worker can hang, then open non-deferred dialog if editor is empty
	pi.on("agent_settled", async (_event, ctx) => {
		lastCtx = ctx;
		for (const q of board.pendingAssistantQuestions()) {
			board.escalateAssistantQuestion(q.workerId);
		}
		if (board.peekAutoDialog()) {
			void maybeOpenDialog(ctx, false);
		}
	});

	pi.on("session_start", async (_event, ctx) => {
		lastCtx = ctx;
		lastStatus = null;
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
		await bgCoordinator.stop();
		const failed = await stopWorkers(board.activeWorkers());
		if (failed.length) logger.log("stop_failed", { workerIds: failed.map(w => w.id) });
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
				await bgCoordinator.stop();
				const clearedDialogs = board.clearPendingDialogs();
				const active = board.activeWorkers();
				const failed = active.length > 0 ? await stopWorkers(active) : [];
				if (failed.length) {
					logger.log("stop_failed", { workerIds: failed.map((w) => w.id), source: "simultan_off" });
				}
				pi.appendEntry(MODE_ENTRY_TYPE, { enabled });
				applyToolLoadout(false);
				syncStatus(ctx);
				syncWidget(ctx);
				if (failed.length > 0) {
					const ids = failed.map((w) => `#${w.id}`).join(", ");
					ctx.ui.notify(
						`Simultan OFF — standard Pi tools restored. Stopped ${active.length - failed.length}/${active.length}; unconfirmed: ${ids}.`,
						"error",
					);
				} else {
					const cleaned = [
						active.length > 0 ? `${active.length} ${active.length === 1 ? "worker" : "workers"} stopped` : "",
						clearedDialogs > 0 ? `${clearedDialogs} pending ${clearedDialogs === 1 ? "dialog" : "dialogs"} cleared` : "",
					].filter(Boolean).join(", ");
					ctx.ui.notify(
						`Simultan OFF — standard Pi tools restored immediately.${cleaned ? ` (${cleaned}.)` : ""}`,
						"info",
					);
				}
				return;
			}
			pi.appendEntry(MODE_ENTRY_TYPE, { enabled });
			applyToolLoadout(true);
			syncStatus(ctx);
			syncWidget(ctx);
			ctx.ui.notify(
				"Simultan ON — chat is coordinator, workers run in parallel in the background.",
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
				const failed = await stopWorkers(active);
				if (failed.length) {
					const ids = failed.map(w => `#${w.id}`).join(", ");
					ctx.ui.notify(`Stopped ${active.length - failed.length}/${active.length}. Unconfirmed: ${ids}. Still active: ${board.activeWorkers().length}.`, "error");
					return;
				}
				for (const w of active) rememberDirectorNote(`Stopped #${w.id} (${w.title})`);
				ctx.ui.notify(`Stopped ${active.length} ${active.length === 1 ? "worker" : "workers"}.`, "info");
				return;
			}

			const id = Number(target.replace(/^#/, ""));
			const w = board.getWorker(id);
			if (!w || !w.abort) {
				ctx.ui.notify(`No active worker #${target} found.`, "warning");
				return;
			}
			if ((await stopWorkers([w])).length) {
				ctx.ui.notify(`Could not confirm stop for #${w.id}.`, "error");
				return;
			}
			rememberDirectorNote(`Stopped #${w.id} (${w.title})`);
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
