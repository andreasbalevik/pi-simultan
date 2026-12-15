import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { RoleName } from "./config.ts";

export type GoalPhase = "explore" | "awaiting_go" | "executing" | "verifying" | "done";
export type WorkerStatus = "running" | "waiting" | "done" | "error" | "stopped";

export interface DialogOption {
	label: string;
	description?: string;
}

export interface ProposedStep {
	role: RoleName;
	title: string;
	task: string;
}

export interface PendingQuestionDialog {
	kind: "question";
	id: string;
	goalId: number;
	workerId: number;
	workerRole: RoleName;
	workerTitle: string;
	question: string;
	context?: string;
	why?: string;
	recommendation?: string;
	options: DialogOption[];
	deferred?: boolean;
	createdAt: number;
	resolve: (answer: string) => void;
}

export interface PendingDecisionDialog {
	kind: "decision";
	id: string;
	goalId: number;
	title: string;
	why: string;
	options: DialogOption[];
	recommendation: string;
	deferred?: boolean;
	createdAt: number;
	resolve: (answer: string) => void;
}

export interface EscalateQuestionPayload {
	note?: string;
	why?: string;
	recommendation?: string;
	options?: DialogOption[];
}

export interface PendingGoDialog {
	kind: "go";
	id: string;
	goalId: number;
	goalTitle: string;
	findings: string[];
	pushback?: string;
	proposedSteps: ProposedStep[];
	deferred?: boolean;
	createdAt: number;
	resolve: (choice: GoDecision) => void;
}

export type GoDecision =
	| { action: "run"; withGoalCheck: boolean }
	| { action: "explore_more"; instruction: string }
	| { action: "adjust"; instruction: string }
	| { action: "cancel" };

export type PendingDialog = PendingQuestionDialog | PendingDecisionDialog | PendingGoDialog;

export interface TeamDecision {
	author: "assistant" | "director";
	id: number;
	goalId: number;
	sourceLabel: string;
	question: string;
	answer: string;
	timestamp: number;
}

export interface GoalPurpose {
	objective: string;
	constraints?: string;
	successCriteria?: string;
}

export interface GoalRecord extends GoalPurpose {
	id: number;
	title: string;
	phase: GoalPhase;
	needsGoalCheck: boolean;
	requiresGo?: boolean;
	pendingReviewSteps?: ProposedStep[];
	createdAt: number;
	finishedAt?: number;
	summary?: string;
}

export interface WorkerRecord {
	id: number;
	goalId: number;
	phase: GoalPhase;
	role: RoleName;
	thinkingLevel?: string;
	title: string;
	task: string;
	status: WorkerStatus;
	activity: string;
	toolCount: number;
	activeTools: Map<string, { name: string; startedAt: number; lastUpdateAt: number; alerted: boolean }>;
	totalTokens?: number;
	directSteerCount?: number;
	steeringQueued?: boolean;
	recentSteps: string[];
	outsideEditPaths: Set<string>;
	checkInCount: number;
	checkInToolMilestone: number;
	lastCheckInAt?: number;
	startedAt: number;
	finishedAt?: number;
	touchedFiles: Set<string>;
	editedFiles: Set<string>;
	handedOff?: boolean;
	summary?: string;
	error?: string;
	steer?: (message: string) => Promise<"queued" | "handled">;
	abort?: () => Promise<void> | void;
}

export class TeamBoard {
	private nextGoalId = 1;
	private nextWorkerId = 1;
	private nextDecisionId = 1;
	private goals = new Map<number, GoalRecord>();
	private workers = new Map<number, WorkerRecord>();
	private dialogQueue: PendingDialog[] = [];
	private assistantQuestions = new Map<number, PendingQuestionDialog>();
	private decisions: TeamDecision[] = [];
	private notifiedOverlaps = new Set<string>();
	private listeners = new Set<() => void>();

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private emit(): void {
		for (const listener of this.listeners) {
			listener();
		}
	}

	ensureGoal(input: GoalPurpose & {
		goalId?: number;
		reviseGoal?: boolean;
		title: string;
		phase: GoalPhase;
		needsGoalCheck: boolean;
	}): GoalRecord {
		const parent = input.goalId === undefined ? undefined : this.goals.get(input.goalId);
		if (input.reviseGoal && !parent) throw new Error("Revising a mandate requires an existing goalId.");
		if (input.reviseGoal && this.pendingApprovalForGoal({ goalId: input.goalId })) {
			throw new Error("Resolve the pending Go or director decision before revising this goal.");
		}
		const purpose = parent ? {
			objective: input.reviseGoal ? input.objective : parent.objective,
			constraints: input.reviseGoal ? input.constraints ?? parent.constraints : parent.constraints,
			successCriteria: input.reviseGoal ? input.successCriteria ?? parent.successCriteria : parent.successCriteria,
		} : input;

		const reuseIfCompatible = (existing: GoalRecord | undefined, allowDone: boolean): GoalRecord | null => {
			if (!existing) return null;
			if (!allowDone && existing.phase === "done") return null;
			const activeSameGoal = this.activeWorkersForGoal(existing.id);
			const hasConflictingPhase = activeSameGoal.some((w) => w.phase !== input.phase);
			if (hasConflictingPhase || (input.reviseGoal && activeSameGoal.length > 0)) return null;
			if (input.reviseGoal) {
				Object.assign(existing, purpose);
				existing.phase = input.phase;
				existing.summary = undefined;
				existing.finishedAt = undefined;
			}
			if (existing.phase === "done") existing.phase = input.phase;
			if (input.needsGoalCheck) existing.needsGoalCheck = true;
			this.emit();
			return existing;
		};

		if (parent) {
			const reused = reuseIfCompatible(parent, true);
			if (reused) return reused;
		}

		// Group parallel workers dispatched with the same active goalTitle under one goal so they hand off together.
		const normalizedTitle = input.title.trim().toLowerCase();
		if (!parent && normalizedTitle) {
			for (const existing of this.goals.values()) {
				if (existing.title.trim().toLowerCase() === normalizedTitle) {
					const reused = reuseIfCompatible(existing, false);
					if (reused) return reused;
				}
			}
		}

		// Preserve the mandate on phase splits unless the director explicitly revised it.
		const goal: GoalRecord = {
			id: this.nextGoalId++,
			title: input.title.trim() || truncate(purpose.objective, 44),
			objective: purpose.objective,
			constraints: purpose.constraints?.trim(),
			successCriteria: purpose.successCriteria?.trim(),
			phase: input.phase,
			needsGoalCheck: input.needsGoalCheck,
			createdAt: Date.now(),
		};
		this.goals.set(goal.id, goal);
		this.emit();
		return goal;
	}

	getGoal(id: number): GoalRecord | undefined {
		return this.goals.get(id);
	}

	listGoals(): GoalRecord[] {
		return Array.from(this.goals.values());
	}

	setGoalPhase(goalId: number, phase: GoalPhase, summary?: string): void {
		const goal = this.goals.get(goalId);
		if (!goal) return;
		goal.phase = phase;
		if (phase === "done") {
			goal.finishedAt = Date.now();
			if (summary) goal.summary = summary;
		}
		this.emit();
	}

	addWorker(input: {
		goalId: number;
		phase?: GoalPhase;
		role: RoleName;
		thinkingLevel?: string;
		title: string;
		task: string;
	}): WorkerRecord {
		const goal = this.goals.get(input.goalId);
		const worker: WorkerRecord = {
			id: this.nextWorkerId++,
			goalId: input.goalId,
			phase: input.phase ?? goal?.phase ?? "executing",
			role: input.role,
			thinkingLevel: input.thinkingLevel,
			title: input.title.trim() || truncate(input.task, 44),
			task: input.task,
			status: "running",
			activity: "starting…",
			toolCount: 0,
			activeTools: new Map(),
			recentSteps: [],
			outsideEditPaths: new Set(),
			checkInCount: 0,
			checkInToolMilestone: 0,
			startedAt: Date.now(),
			touchedFiles: new Set(),
			editedFiles: new Set(),
		};
		this.workers.set(worker.id, worker);
		this.emit();
		return worker;
	}

	getWorker(id: number): WorkerRecord | undefined {
		return this.workers.get(id);
	}

	listWorkers(): WorkerRecord[] {
		return Array.from(this.workers.values());
	}

	workersForGoal(goalId: number): WorkerRecord[] {
		return this.listWorkers().filter((w) => w.goalId === goalId);
	}

	activeWorkers(): WorkerRecord[] {
		return this.listWorkers().filter((w) => w.status === "running" || w.status === "waiting");
	}

	activeWorkersForGoal(goalId: number): WorkerRecord[] {
		return this.activeWorkers().filter((w) => w.goalId === goalId);
	}

	/**
	 * Workers to display in the live bar: all active workers plus any already-finished sibling
	 * workers belonging to a goal that still has active work running (so early completions stay visible).
	 */
	visibleBarWorkers(): WorkerRecord[] {
		const active = this.activeWorkers();
		if (active.length === 0) return [];
		const activeGoalIds = new Set(active.map((w) => w.goalId));
		return this.listWorkers().filter(
			(w) => w.status === "running" || w.status === "waiting" || (!w.handedOff && activeGoalIds.has(w.goalId)),
		);
	}

	updateActivity(workerId: number, activity: string): void {
		const w = this.workers.get(workerId);
		if (!w || (w.status !== "running" && w.status !== "waiting")) return;
		w.activity = activity;
		this.emit();
	}

	recordToolStep(workerId: number, activity: string, tool?: { toolCallId: string; toolName: string }, now = Date.now()): void {
		const w = this.workers.get(workerId);
		if (!w || (w.status !== "running" && w.status !== "waiting")) return;
		w.toolCount += 1;
		w.activity = activity;
		if (tool) {
			w.activeTools.set(tool.toolCallId, { name: tool.toolName, startedAt: now, lastUpdateAt: now, alerted: false });
		}
		w.recentSteps.push(activity);
		if (w.recentSteps.length > 8) {
			w.recentSteps.shift();
		}
		this.emit();
	}

	recordToolUpdate(workerId: number, toolCallId: string, now = Date.now()): void {
		const tool = this.workers.get(workerId)?.activeTools.get(toolCallId);
		if (!tool) return;
		tool.lastUpdateAt = now;
		tool.alerted = false;
	}

	finishTool(workerId: number, toolCallId: string): void {
		const w = this.workers.get(workerId);
		if (!w?.activeTools.delete(toolCallId)) return;
		if (w.status === "running") w.activity = w.activeTools.values().next().value?.name ?? "thinking…";
		this.emit();
	}

	setSteeringQueued(workerId: number, queued: boolean): void {
		const worker = this.workers.get(workerId);
		if (!worker || (worker.status !== "running" && worker.status !== "waiting")) return;
		worker.steeringQueued = queued;
		this.emit();
	}

	recordTokenUsage(workerId: number, totalTokens: number): void {
		const w = this.workers.get(workerId);
		if (!w) return;
		w.totalTokens = totalTokens;
		this.emit();
	}

	markCheckIn(workerId: number, now = Date.now()): void {
		const w = this.workers.get(workerId);
		if (!w) return;
		w.lastCheckInAt = now;
		w.checkInCount += 1;
		w.checkInToolMilestone = w.toolCount;
		w.outsideEditPaths.clear();
		this.emit();
	}

	unhandedFinishedWorkersForGoal(goalId: number): WorkerRecord[] {
		return this.workersForGoal(goalId).filter(
			(w) => !w.handedOff && (w.status === "done" || w.status === "error" || w.status === "stopped"),
		);
	}

	startGoalCheck(goal: GoalRecord, finished: WorkerRecord[], enabled: boolean): boolean {
		const hasReviewSteps = (goal.pendingReviewSteps?.length ?? 0) > 0;
		if (goal.phase !== "executing" || (!goal.needsGoalCheck && !hasReviewSteps)) return false;
		if (!finished.some(w => w.phase === "executing")) return false;
		goal.needsGoalCheck = false;
		if (!enabled || finished.some(w => w.status !== "done")) {
			goal.pendingReviewSteps = undefined;
			return false;
		}

		this.setGoalPhase(goal.id, "verifying");
		return true;
	}

	markWorkersHandedOff(workers: WorkerRecord[]): void {
		for (const w of workers) {
			w.handedOff = true;
		}
	}

	recordFileTouch(workerId: number, filePath: string, isEdit: boolean, cwd?: string): WorkerRecord[] {
		const w = this.workers.get(workerId);
		if (!w || !filePath) return [];
		const normalized = normalizeBoardPath(filePath, cwd);
		w.touchedFiles.add(normalized);
		if (isEdit) {
			w.editedFiles.add(normalized);
			if (cwd && isPathOutsideCwd(filePath, cwd) && !isTempPath(filePath, cwd)) {
				w.outsideEditPaths.add(normalized);
			}
		}

		const overlapping: WorkerRecord[] = [];
		if (isEdit) {
			for (const other of this.activeWorkers()) {
				if (other.id === workerId) continue;
				// Only warn roles that can actually edit files; read-only scouts/advisors don't overwrite
				if (other.role !== "worker") continue;
				if (other.touchedFiles.has(normalized)) {
					const pairKey = [Math.min(workerId, other.id), Math.max(workerId, other.id), normalized].join(":");
					if (!this.notifiedOverlaps.has(pairKey)) {
						this.notifiedOverlaps.add(pairKey);
						overlapping.push(other);
					}
				}
			}
		}

		this.emit();
		return overlapping;
	}

	finishWorker(workerId: number, status: "done" | "error" | "stopped", detail?: string): void {
		const w = this.workers.get(workerId);
		if (!w) return;
		w.status = status;
		w.finishedAt = Date.now();
		w.activeTools.clear();
		w.steeringQueued = false;
		if (status === "done") {
			w.summary = detail;
			w.activity = "done";
		} else if (status === "error") {
			w.error = detail;
			w.activity = detail ? `failed: ${truncate(detail, 34)}` : "failed";
		} else {
			w.activity = "stopped";
		}

		this.dialogQueue = this.dialogQueue.filter(
			(d) => !(d.kind === "question" && d.workerId === workerId),
		);
		this.assistantQuestions.delete(workerId);
		this.emit();
	}

	enqueueAssistantQuestion(input: {
		workerId: number;
		question: string;
		context?: string;
		options?: DialogOption[];
		resolve: (answer: string) => void;
	}): PendingQuestionDialog | null {
		const w = this.workers.get(input.workerId);
		if (!w) return null;

		const item: PendingQuestionDialog = {
			kind: "question",
			id: `q-${w.id}-${Date.now()}`,
			goalId: w.goalId,
			workerId: w.id,
			workerRole: w.role,
			workerTitle: w.title,
			question: input.question,
			context: input.context,
			options: input.options ?? [],
			createdAt: Date.now(),
			resolve: input.resolve,
		};

		w.status = "waiting";
		w.activity = `asking assistant: ${truncate(input.question, 30)}`;
		this.assistantQuestions.set(w.id, item);
		this.emit();
		return item;
	}

	getAssistantQuestion(workerId: number): PendingQuestionDialog | undefined {
		return this.assistantQuestions.get(workerId);
	}

	pendingAssistantQuestions(): PendingQuestionDialog[] {
		return Array.from(this.assistantQuestions.values());
	}

	answerAssistantQuestion(
		workerId: number,
		answer: string,
	): { item: PendingQuestionDialog; decision: TeamDecision } | null {
		const item = this.assistantQuestions.get(workerId);
		if (!item) return null;
		this.assistantQuestions.delete(workerId);

		const w = this.workers.get(workerId);
		if (w && w.status === "waiting") {
			w.status = "running";
			w.activity = "resuming with answer…";
		}

		const decision: TeamDecision = {
			id: this.nextDecisionId++,
			goalId: item.goalId,
			author: "assistant",
			sourceLabel: `#${item.workerId} ${item.workerRole} (${item.workerTitle})`,
			question: item.question,
			answer,
			timestamp: Date.now(),
		};
		this.decisions.push(decision);
		this.emit();

		item.resolve(answer);
		return { item, decision };
	}

	escalateAssistantQuestion(
		workerId: number,
		noteOrPayload?: string | EscalateQuestionPayload,
	): PendingQuestionDialog | null {
		const item = this.assistantQuestions.get(workerId);
		if (!item) return null;
		this.assistantQuestions.delete(workerId);

		const payload: EscalateQuestionPayload =
			typeof noteOrPayload === "string" ? { note: noteOrPayload } : (noteOrPayload ?? {});

		if (payload.why?.trim()) {
			item.why = payload.why.trim();
		}
		if (payload.recommendation?.trim()) {
			item.recommendation = payload.recommendation.trim();
		}
		if (payload.options && payload.options.length > 0) {
			item.options = payload.options;
		}
		if (payload.note?.trim()) {
			const prefix = `Assistant note: ${payload.note.trim()}`;
			item.context = item.context?.trim() ? `${prefix}\n\n${item.context.trim()}` : prefix;
			if (!item.recommendation) {
				item.recommendation = payload.note.trim();
			}
		}

		const w = this.workers.get(workerId);
		if (w && w.status === "waiting") {
			w.activity = `waiting: ${truncate(item.question, 38)}`;
		}

		this.dialogQueue.push(item);
		this.emit();
		return item;
	}

	enqueueDecisionDialog(input: {
		goalId?: number;
		title: string;
		why: string;
		options: DialogOption[];
		recommendation: string;
		resolve: (answer: string) => void;
	}): PendingDecisionDialog {
		let goalId = input.goalId && input.goalId > 0 ? input.goalId : 0;
		if (goalId === 0) {
			const openGoals = Array.from(this.goals.values()).filter((g) => g.phase !== "done");
			if (openGoals.length === 1) {
				goalId = openGoals[0].id;
			}
		}
		if (goalId > 0) {
			// Replace any stale pending decision dialog for the same goal (prevents main/bg race duplicates)
			this.dialogQueue = this.dialogQueue.filter(
				(d) => !(d.kind === "decision" && d.goalId === goalId),
			);
		}

		const item: PendingDecisionDialog = {
			kind: "decision",
			id: `dec-${goalId}-${Date.now()}`,
			goalId,
			title: input.title.trim(),
			why: input.why.trim(),
			options: input.options,
			recommendation: input.recommendation.trim(),
			createdAt: Date.now(),
			resolve: input.resolve,
		};

		this.dialogQueue.push(item);
		this.emit();
		return item;
	}

	enqueueGoDialog(input: {
		goalId: number;
		findings: string[];
		pushback?: string;
		proposedSteps: ProposedStep[];
		resolve: (choice: GoDecision) => void;
	}): PendingGoDialog | null {
		const goal = this.goals.get(input.goalId);
		if (!goal) return null;

		// Replace any stale Go dialog for the same goal
		this.dialogQueue = this.dialogQueue.filter(
			(d) => !(d.kind === "go" && d.goalId === input.goalId),
		);

		const item: PendingGoDialog = {
			kind: "go",
			id: `go-${goal.id}-${Date.now()}`,
			goalId: goal.id,
			goalTitle: goal.title,
			findings: input.findings,
			pushback: input.pushback,
			proposedSteps: input.proposedSteps,
			createdAt: Date.now(),
			resolve: input.resolve,
		};

		goal.phase = "awaiting_go";
		goal.requiresGo = true;
		this.dialogQueue.push(item);
		this.emit();
		return item;
	}

	pendingApprovalForGoal(input: { goalId?: number; title?: string }): { goal: GoalRecord; kind: "go" | "decision" } | null {
		const candidates: GoalRecord[] = [];
		if (input.goalId !== undefined) {
			const exact = this.goals.get(input.goalId);
			if (exact) candidates.push(exact);
		}
		const normalized = input.title?.trim().toLowerCase();
		if (normalized) {
			for (const g of this.goals.values()) {
				if (g.phase !== "done" && g.title.trim().toLowerCase() === normalized && !candidates.includes(g)) {
					candidates.push(g);
				}
			}
		}

		for (const goal of candidates) {
			if (goal.phase === "awaiting_go" || goal.requiresGo) {
				return { goal, kind: "go" };
			}
			const pending = this.dialogQueue.find(
				(d) => d.goalId === goal.id && (d.kind === "go" || d.kind === "decision"),
			);
			if (pending) {
				return { goal, kind: pending.kind === "go" ? "go" : "decision" };
			}
		}
		return null;
	}

	clearPendingDialogs(): number {
		const cleared = this.dialogQueue.length + this.assistantQuestions.size;
		this.dialogQueue = [];
		this.assistantQuestions.clear();
		for (const goal of this.goals.values()) {
			if (goal.phase === "awaiting_go") {
				goal.phase = "explore";
			}
			goal.pendingReviewSteps = undefined;
			goal.needsGoalCheck = false;
		}
		if (cleared > 0) this.emit();
		return cleared;
	}

	peekDialog(): PendingDialog | undefined {
		return this.dialogQueue[0];
	}

	/** Returns the next dialog that has not been manually deferred by Esc. */
	peekAutoDialog(): PendingDialog | undefined {
		return this.dialogQueue.find((d) => !d.deferred);
	}

	pendingDialogCount(): number {
		return this.dialogQueue.length;
	}

	deferDialog(dialogId: string): void {
		const idx = this.dialogQueue.findIndex((d) => d.id === dialogId);
		if (idx < 0) return;
		const [item] = this.dialogQueue.splice(idx, 1);
		item.deferred = true;
		this.dialogQueue.push(item);
		this.emit();
	}

	resolveQuestion(dialogId: string, answer: string): { item: PendingQuestionDialog; decision: TeamDecision } | null {
		const idx = this.dialogQueue.findIndex((d) => d.id === dialogId && d.kind === "question");
		if (idx < 0) return null;
		const [item] = this.dialogQueue.splice(idx, 1) as [PendingQuestionDialog];

		const w = this.workers.get(item.workerId);
		if (w && w.status === "waiting") {
			w.status = "running";
			w.activity = "resuming with answer…";
		}

		const decision: TeamDecision = {
			id: this.nextDecisionId++,
			goalId: item.goalId,
			author: "director",
			sourceLabel: `#${item.workerId} ${item.workerRole} (${item.workerTitle})`,
			question: item.question,
			answer,
			timestamp: Date.now(),
		};
		this.decisions.push(decision);
		this.emit();

		item.resolve(answer);
		return { item, decision };
	}

	resolveDecision(dialogId: string, answer: string): { item: PendingDecisionDialog; decision: TeamDecision } | null {
		const idx = this.dialogQueue.findIndex((d) => d.id === dialogId && d.kind === "decision");
		if (idx < 0) return null;
		const [item] = this.dialogQueue.splice(idx, 1) as [PendingDecisionDialog];

		const decision: TeamDecision = {
			id: this.nextDecisionId++,
			goalId: item.goalId,
			author: "director",
			sourceLabel: item.goalId > 0 ? `Goal ${item.goalId} (${item.title})` : item.title,
			question: item.title,
			answer,
			timestamp: Date.now(),
		};
		this.decisions.push(decision);
		this.emit();

		item.resolve(answer);
		return { item, decision };
	}

	resolveGo(dialogId: string, choice: GoDecision): { item: PendingGoDialog; decision: TeamDecision } | null {
		const idx = this.dialogQueue.findIndex((d) => d.id === dialogId && d.kind === "go");
		if (idx < 0) return null;
		const [item] = this.dialogQueue.splice(idx, 1) as [PendingGoDialog];

		const summaryAnswer =
			choice.action === "run"
				? choice.withGoalCheck
					? "Run execution + goal check"
					: "Run execution"
				: choice.action === "explore_more"
					? `Explore more: ${choice.instruction}`
					: choice.action === "adjust"
						? `Adjust plan: ${choice.instruction}`
						: "Cancelled";

		const goal = this.goals.get(item.goalId);
		if (goal) {
			if (choice.action === "run") {
				goal.requiresGo = false;
				if (goal.phase === "awaiting_go") goal.phase = "executing";
			} else if (choice.action === "cancel") {
				goal.requiresGo = false;
				if (goal.phase === "awaiting_go") goal.phase = "done";
			} else if (goal.phase === "awaiting_go") {
				goal.phase = "explore";
			}
		}

		const decision: TeamDecision = {
			id: this.nextDecisionId++,
			goalId: item.goalId,
			author: "director",
			sourceLabel: `Goal ${item.goalId} (${item.goalTitle})`,
			question: "Ready to execute?",
			answer: summaryAnswer,
			timestamp: Date.now(),
		};
		this.decisions.push(decision);
		this.emit();

		item.resolve(choice);
		return { item, decision };
	}

	getDecisions(goalId?: number): TeamDecision[] {
		if (goalId === undefined) return [...this.decisions];
		return this.decisions.filter((d) => d.goalId === goalId);
	}

	clearFinished(): number {
		let removed = 0;
		for (const [id, w] of this.workers) {
			if (w.handedOff) {
				this.workers.delete(id);
				removed++;
			}
		}
		for (const [gid, g] of this.goals) {
			if (g.phase === "done" && this.workersForGoal(gid).length === 0) {
				this.goals.delete(gid);
			}
		}
		if (removed > 0) this.emit();
		return removed;
	}

	formatTeamSnapshot(excludeWorkerId?: number): string {
		const goals = this.listGoals();
		const workers = this.listWorkers().filter((w) => w.id !== excludeWorkerId);
		if (goals.length === 0 && workers.length === 0 && this.decisions.length === 0) {
			return "No active goals or workers yet.";
		}

		const lines: string[] = [];

		const activeGoals = goals.filter((g) => g.phase !== "done");
		if (activeGoals.length > 0) {
			lines.push("## Active goals and workers");
			for (const g of activeGoals) {
				lines.push(`- Goal ${g.id} [${phaseLabel(g.phase)}]: "${g.title}"`);
				if (excludeWorkerId === undefined) lines.push(formatGoalBrief(g));
				for (const w of workers.filter((x) => x.goalId === g.id)) {
					const files = w.editedFiles.size > 0
						? ` | edited: ${Array.from(w.editedFiles).slice(0, 5).join(", ")}`
						: w.touchedFiles.size > 0
							? ` | reading: ${Array.from(w.touchedFiles).slice(0, 4).join(", ")}`
							: "";
					lines.push(`  - #${w.id} [${w.role}] "${w.title}" (${w.status}: ${w.activity})${files}`);
				}
			}
		}

		const recentDone = workers.filter((w) => w.status === "done").slice(-5);
		if (recentDone.length > 0) {
			lines.push("## Recently completed work");
			for (const w of recentDone) {
				const brief = w.summary ? truncate(w.summary, 150) : "done";
				lines.push(`- #${w.id} [${w.role}] (Goal ${w.goalId}) "${w.title}": ${brief}`);
			}
		}

		const recentErrors = workers.filter((w) => w.status === "error").slice(-5);
		if (recentErrors.length > 0) {
			lines.push("## Failed workers");
			for (const w of recentErrors) {
				lines.push(`- #${w.id} [${w.role}] (Goal ${w.goalId}) "${w.title}": ${truncate(w.error ?? "Unknown error", 180)}`);
			}
		}

		if (this.decisions.length > 0) {
			lines.push("## Decisions");
			for (const d of this.decisions.slice(-8)) {
				lines.push(`- ${d.author === "director" ? "Director" : "Assistant"} (${d.sourceLabel}) ${truncate(d.question, 80)} → ${truncate(d.answer, 110)}`);
			}
		}

		return lines.join("\n") || "No active goals or workers yet.";
	}
}

export type ShortcutCommand =
	| { action: "steer"; workerId: number; message: string }
	| { action: "spawn"; role: RoleName; title: string; task: string };

/** Fast 0ms shortcuts in input: "#2 <msg>" or "scout:/worker:/advisor: <task>". */
export function parseQuickShortcut(rawText: string, board: TeamBoard): ShortcutCommand | null {
	const text = rawText.trim();
	if (!text) return null;

	const idMatch = text.match(/^#(\d+)\s+([\s\S]+)$/);
	if (idMatch) {
		const workerId = Number(idMatch[1]);
		const target = board.getWorker(workerId);
		if (target && (target.status === "running" || target.status === "waiting")) {
			return { action: "steer", workerId, message: idMatch[2].trim() };
		}
	}

	const roleMatch = text.match(/^@?(scout|worker|advisor)\s*:\s*([\s\S]+)$/i);
	if (roleMatch) {
		const role = roleMatch[1].toLowerCase() as RoleName;
		const task = roleMatch[2].trim();
		if (task) {
			const words = task.replace(/\s+/g, " ").split(" ").slice(0, 6).join(" ");
			return { action: "spawn", role, title: truncate(words, 44), task };
		}
	}

	// Direct steering: while exactly one worker is running, a plain message goes
	// straight to it (0 ms) instead of waiting for a coordinator turn. Questions and
	// ambiguous multi-worker messages still go to the main model.
	if (!text.startsWith("/") && !text.startsWith("#") && !text.endsWith("?")) {
		const running = board.listWorkers().filter((w) => w.status === "running");
		if (running.length === 1) return { action: "steer", workerId: running[0].id, message: text };
	}

	return null;
}

export const HANDOFF_INLINE_MAX_CHARS = 5_000;
const HANDOFF_EXCERPT_CHARS = 3_000;

function formatWorkerSummaryForHandoff(
	goalId: number,
	worker: WorkerRecord,
	spillDir?: string,
): string {
	const summary = worker.summary ?? "";
	if (summary.length <= HANDOFF_INLINE_MAX_CHARS) return summary;

	// Spill oversized worker reports to disk (decompress-to-file) so coordinator context stays lean.
	let savedPath: string | null = null;
	try {
		const dir = spillDir ?? os.tmpdir();
		fs.mkdirSync(dir, { recursive: true });
		const filePath = path.join(dir, `simultan-handoff-g${goalId}-w${worker.id}-${Date.now()}.md`);
		fs.writeFileSync(filePath, summary, { encoding: "utf8", mode: 0o600 });
		savedPath = filePath;
	} catch {
		savedPath = null;
	}

	const rawSlice = summary.slice(0, HANDOFF_EXCERPT_CHARS);
	const cutAt = rawSlice.lastIndexOf("\n");
	const excerpt = (cutAt > HANDOFF_EXCERPT_CHARS * 0.6 ? rawSlice.slice(0, cutAt) : rawSlice).trimEnd();
	const tail = savedPath
		? `… (truncated from ${summary.length} chars; full report saved to ${savedPath} — use \`read\` if needed)`
		: `… (truncated from ${summary.length} chars)`;
	return `${excerpt}\n\n${tail}`;
}

export function formatGoalBrief(goal: GoalPurpose): string {
	return [
		`Desired outcome: ${goal.objective}`,
		goal.constraints && `Constraints: ${goal.constraints}`,
		goal.successCriteria && `Success criteria: ${goal.successCriteria}`,
	].filter(Boolean).join("\n");
}

export type ReviewResult = "verified" | "unmet" | "unverified";

// Only independent checks count. Finishing a session is not a positive verdict.
export function reviewResult(workers: WorkerRecord[]): ReviewResult | undefined {
	const checks = workers.filter(w => w.role === "advisor" && w.phase === "verifying");
	if (!checks.length) return undefined;
	if (checks.some(w => w.status === "done" && /^\[UNMET\][ \t]+\S/m.test(w.summary ?? ""))) return "unmet";
	if (workers.some(w => w.status !== "done")) return "unverified";

	const supported = checks.every(w => /^\[MET\] \S[^\r\n]* => \S/.test(w.summary ?? ""));
	return supported ? "verified" : "unverified";
}

/** Formats completed worker results for a goal so the coordinator can act with full context. */
export function formatGoalHandoff(
	goal: GoalRecord,
	workers: WorkerRecord[],
	board: TeamBoard,
	opts?: { spillDir?: string },
): string {
	const lines: string[] = [
		`[Simultan handoff] Goal ${goal.id} ("${goal.title}") — phase: ${phaseLabel(goal.phase)}`,
		formatGoalBrief(goal),
	];
	const review = reviewResult(workers);
	if (review) lines.push(`Independent check: ${review}`);
	lines.push("");

	for (const w of workers) {
		const files = w.editedFiles.size > 0 ? ` | edited: ${Array.from(w.editedFiles).join(", ")}` : "";
		lines.push(`### #${w.id} [${w.role}] ${w.title} (${w.status}${files})`);
		if (w.status === "error") {
			lines.push(`Error: ${w.error ?? "Unknown error"}`);
		} else if (w.summary) {
			lines.push(formatWorkerSummaryForHandoff(goal.id, w, opts?.spillDir));
		} else {
			lines.push(`Status: ${w.status}`);
		}
		lines.push("");
	}

	const decisions = board.getDecisions(goal.id);
	if (decisions.length > 0) {
		lines.push("### Decisions for this goal");
		for (const d of decisions) {
			lines.push(`- ${d.author === "director" ? "Director" : "Assistant"}: ${d.question} → ${d.answer}`);
		}
		lines.push("");
	}

	const stillActive = board.activeWorkers();
	if (stillActive.length > 0) {
		lines.push("### Still running");
		for (const w of stillActive) {
			lines.push(`- #${w.id} [${w.role}] (Goal ${w.goalId}) "${w.title}" (${workerStatusLabel(w, board)})`);
		}
	}

	return lines.join("\n").trim();
}

export function splitGoSteps(steps: ProposedStep[]): { execution: ProposedStep[]; review: ProposedStep[] } {
	if (!steps.some((step) => step.role !== "advisor")) {
		return { execution: [...steps], review: [] };
	}
	return {
		execution: steps.filter((step) => step.role !== "advisor"),
		review: steps.filter((step) => step.role === "advisor"),
	};
}

export function phaseLabel(phase: GoalPhase): string {
	switch (phase) {
		case "explore":
			return "Explore";
		case "awaiting_go":
			return "Awaiting Go";
		case "executing":
			return "Executing";
		case "verifying":
			return "Verifying";
		case "done":
			return "Done";
	}
}

/** Calm, fixed status label for the live worker bar so tool/thinking churn does not flicker. */
export function workerStatusLabel(worker: WorkerRecord, board?: TeamBoard): string {
	switch (worker.status) {
		case "running":
			if (worker.steeringQueued) {
				const tools = Array.from(worker.activeTools.values(), tool => tool.name).join(", ");
				return `steering queued (${tools || "next turn"})`;
			}
			return "working";
		case "waiting":
			if (!board) return "waiting";
			return board.getAssistantQuestion(worker.id) ? "waiting (assistant)" : "waiting (you)";
		case "done":
			return "done";
		case "stopped":
			return "stopped";
		case "error":
			return "failed";
	}
}

export function truncate(text: string, maxLen: number): string {
	const single = text.replace(/\s+/g, " ").trim();
	if (single.length <= maxLen) return single;
	return `${single.slice(0, Math.max(1, maxLen - 1))}…`;
}

/**
 * Formats a bash command for recentSteps/check-in evaluation without losing the actual command
 * behind a leading `cd /long/path && ...` prefix. Bare `cd` commands remain visible as bare `cd`.
 */
export function describeBashActivity(command: string): string {
	const single = command.replace(/\s+/g, " ").trim();
	if (!single) return "running command";
	const cdPrefix = single.match(/^cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))\s*(?:&&|;)\s*(.+)$/);
	if (cdPrefix) {
		const dir = cdPrefix[1] ?? cdPrefix[2] ?? cdPrefix[3] ?? "";
		const rest = cdPrefix[4]?.trim() ?? "";
		const shortDir = path.basename(dir.replace(/\/+$/, "")) || dir;
		if (rest) {
			return `running [${shortDir}]: ${truncate(rest, 140)}`;
		}
	}
	return `running: ${truncate(single, 140)}`;
}

export const CHECKIN_COOLDOWN_MS = 90_000;
export const CHECKIN_MIN_STEPS = 18;
export const CHECKIN_STEP_INTERVAL = 10;
export const CHECKIN_RUNTIME_MS = 180_000;
export const CHECKIN_TOOL_STUCK_MS = 90_000;
export const CHECKIN_MAX_PER_WORKER = 3;
export const CHECKIN_STALEMATE_LIMIT = 2;

export function takeSilentToolAlert(worker: WorkerRecord, now = Date.now()): string | null {
	if (worker.status !== "running") return null;
	const alerts: string[] = [];

	for (const tool of worker.activeTools.values()) {
		if (tool.name === "ask_assistant" || tool.alerted || now - tool.lastUpdateAt < CHECKIN_TOOL_STUCK_MS) continue;
		tool.alerted = true;
		alerts.push(`Tool "${tool.name}" running for ${formatElapsed(tool.startedAt, now)}, no update for ${formatElapsed(tool.lastUpdateAt, now)}`);
	}

	return alerts.join("; ") || null;
}

export function formatSteerStatus(worker: WorkerRecord, disposition: "queued" | "handled"): string {
	if (disposition === "handled") return `Input for #${worker.id} handled by an extension.`;
	const active = Array.from(worker.activeTools.values(), tool => tool.name).join(", ");
	return `Queued for #${worker.id} after the current turn${active ? ` (active: ${active})` : ""}. Running tools are not interrupted.`;
}

/** Model-based checks have a separate budget from tool silence alerts. */
export function detectCheckInReason(worker: WorkerRecord, now = Date.now()): string | null {
	if (worker.status !== "running") return null;
	if (worker.checkInCount >= CHECKIN_MAX_PER_WORKER) return null;
	if (worker.lastCheckInAt !== undefined && now - worker.lastCheckInAt < CHECKIN_COOLDOWN_MS) {
		return null;
	}

	if (worker.outsideEditPaths.size > 0) {
		const paths = Array.from(worker.outsideEditPaths).slice(0, 3).join(", ");
		return `Edited file outside project (${paths})`;
	}

	if (
		worker.toolCount >= CHECKIN_MIN_STEPS &&
		worker.toolCount >= worker.checkInToolMilestone + CHECKIN_STEP_INTERVAL
	) {
		return `Many tool steps (${worker.toolCount} steps) without finishing`;
	}

	if (now - worker.startedAt >= CHECKIN_RUNTIME_MS) {
		return `Running for ${formatElapsed(worker.startedAt, now)} without finishing`;
	}

	return null;
}

/**
 * Tactical step/runtime drift can be steered directly to the worker without waking the coordinator,
 * up to CHECKIN_STALEMATE_LIMIT times. Boundary edits, hanging tools, and stalemates escalate.
 */
export function shouldDirectSteerCheckIn(worker: WorkerRecord, reason: string): boolean {
	if (reason.startsWith("Edited file outside project") || reason.startsWith('Tool "')) {
		return false;
	}
	return (worker.directSteerCount ?? 0) < CHECKIN_STALEMATE_LIMIT;
}

export function formatCompactTokens(tokens: number): string {
	if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
	if (tokens >= 10_000) return `${Math.round(tokens / 1_000)}k`;
	if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}k`;
	return String(tokens);
}

export function formatWorkerCheckIn(
	worker: WorkerRecord,
	goal: GoalRecord | undefined,
	reason: string,
	evaluatorNote?: string,
): string {
	const files = worker.editedFiles.size > 0
		? Array.from(worker.editedFiles).slice(0, 6).join(", ")
		: "none yet";
	const steps = worker.recentSteps.slice(-6).map((s) => `- ${s}`).join("\n") || "- (no steps logged)";

	return [
		`[Simultan check-in] Worker #${worker.id} [${worker.role}] "${worker.title}" (Goal ${worker.goalId})`,
		goal ? `Goal: ${goal.title}` : "",
		`Worker task: ${worker.task}`,
		`Check-in reason: ${reason}`,
		evaluatorNote ? `Evaluator note: ${evaluatorNote}` : "",
		`Status: ${formatElapsed(worker.startedAt)} · ${worker.toolCount} steps · edited files: ${files}`,
		"Recent steps:",
		steps,
		"",
		"If drifting, steer the worker back to its task. Stop only if genuinely stuck.",
	].filter((line, idx, arr) => line !== "" || (idx > 0 && arr[idx - 1] !== "")).join("\n");
}

export function formatAssistantQuestion(
	item: PendingQuestionDialog,
	goal: GoalRecord | undefined,
): string {
	const lines = [
		`[Simultan question] Worker #${item.workerId} [${item.workerRole}] "${item.workerTitle}" (Goal ${item.goalId}) needs clarification:`,
		goal ? formatGoalBrief(goal) : "",
		item.context?.trim() ? `Context: ${item.context.trim()}` : "",
		`Question: ${item.question}`,
	].filter(Boolean);

	if (item.options.length > 0) {
		lines.push("Options:");
		for (const opt of item.options) {
			lines.push(`- ${opt.label}${opt.description ? ` (${opt.description})` : ""}`);
		}
	}

	lines.push(`Use reply_question for #${item.workerId}. Escalate unresolved choices; never grant tentative approval.`);
	return lines.join("\n");
}

export type CheckInVerdict =
	| { action: "ok" }
	| { action: "intervene"; note: string };

export function parseCheckInVerdict(text: string): CheckInVerdict {
	const cleaned = text.trim();
	if (!cleaned || /^OK\b/i.test(cleaned)) {
		return { action: "ok" };
	}
	return { action: "intervene", note: cleaned };
}

export function isPathOutsideCwd(filePath: string, cwd: string): boolean {
	const trimmed = filePath.trim();
	if (!trimmed) return false;
	const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(cwd, trimmed);
	const rel = path.relative(path.resolve(cwd), resolved);
	return rel.startsWith("..") || path.isAbsolute(rel);
}

export function isTempPath(filePath: string, cwd?: string): boolean {
	const trimmed = filePath.trim();
	if (!trimmed) return false;
	const resolved = path.isAbsolute(trimmed)
		? path.resolve(trimmed)
		: cwd
			? path.resolve(cwd, trimmed)
			: path.resolve(trimmed);
	const tempRoots = [os.tmpdir(), "/tmp", "/private/tmp"];
	return tempRoots.some((root) => {
		const rel = path.relative(path.resolve(root), resolved);
		return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
	});
}

export function normalizeBoardPath(filePath: string, cwd?: string): string {
	const trimmed = filePath.trim();
	if (!cwd || !path.isAbsolute(trimmed)) return trimmed;
	const rel = path.relative(cwd, trimmed);
	return rel && !rel.startsWith("..") ? rel : trimmed;
}

export function formatElapsed(startedAt: number, finishedAt?: number): string {
	const secs = Math.max(0, Math.round(((finishedAt ?? Date.now()) - startedAt) / 1000));
	if (secs < 60) return `${secs}s`;
	const mins = Math.floor(secs / 60);
	const rem = secs % 60;
	return `${mins}m${rem}s`;
}

/** Parses `git status --porcelain` lines into `[statusCode, relativePath]` pairs. */
export function parseGitStatusPorcelain(output: string): Array<{ status: string; filePath: string }> {
	const entries: Array<{ status: string; filePath: string }> = [];
	for (const rawLine of output.split(/\r?\n/)) {
		if (rawLine.length < 4) continue;
		const status = rawLine.slice(0, 2);
		let filePath = rawLine.slice(3).trim();
		const renameIdx = filePath.indexOf(" -> ");
		if (renameIdx >= 0) filePath = filePath.slice(renameIdx + 4).trim();
		if (filePath.startsWith('"') && filePath.endsWith('"')) {
			filePath = filePath.slice(1, -1);
		}
		if (filePath) entries.push({ status, filePath });
	}
	return entries;
}

function snapshotSingleGitRepo(repoDir: string, prefix: string, out: Map<string, string>): void {
	try {
		const raw = execFileSync("git", ["-C", repoDir, "status", "--porcelain", "-uall"], {
			encoding: "utf8",
			timeout: 1500,
			stdio: ["ignore", "pipe", "ignore"],
		});
		for (const { status, filePath } of parseGitStatusPorcelain(raw)) {
			const full = path.join(repoDir, filePath);
			let sig = `${status}:missing`;
			try {
				const st = fs.statSync(full);
				sig = `${status}:${Math.trunc(st.mtimeMs)}:${st.size}`;
			} catch {
				// deleted file keeps :missing signature
			}
			const key = prefix ? path.posix.join(prefix, filePath) : filePath;
			out.set(key, sig);
		}
	} catch {
		// Best-effort tracking only; never fail worker lifecycle
	}
}

/**
 * Captures dirty git paths in `cwd` (or immediate child git repos when `cwd` is a multi-repo workspace).
 * Used before/after a `worker` run so edits made through `bash` are still recorded in `editedFiles`.
 */
export function snapshotGitDirtyFiles(cwd: string): Map<string, string> {
	const result = new Map<string, string>();
	try {
		if (fs.existsSync(path.join(cwd, ".git"))) {
			snapshotSingleGitRepo(cwd, "", result);
			return result;
		}
		const entries = fs.readdirSync(cwd, { withFileTypes: true });
		let checked = 0;
		for (const entry of entries) {
			if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
			const subDir = path.join(cwd, entry.name);
			if (!fs.existsSync(path.join(subDir, ".git"))) continue;
			snapshotSingleGitRepo(subDir, entry.name, result);
			checked += 1;
			if (checked >= 20) break;
		}
	} catch {
		// Ignore unreadable directories
	}
	return result;
}

/** Returns paths that appeared or changed between two `snapshotGitDirtyFiles` snapshots. */
export function diffGitDirtyFiles(before: Map<string, string>, after: Map<string, string>): string[] {
	const changed: string[] = [];
	for (const [filePath, sig] of after) {
		if (before.get(filePath) !== sig) {
			changed.push(filePath);
		}
	}
	return changed;
}

/** Excludes git-dirty paths already claimed by overlapping sibling workers so parallel edits aren't misattributed. */
export function filterSiblingGitEdits(
	board: TeamBoard,
	worker: WorkerRecord,
	changedPaths: string[],
	now = Date.now(),
): string[] {
	const siblingClaimed = new Set<string>();
	for (const other of board.listWorkers()) {
		if (other.id === worker.id) continue;
		const otherEnd = other.finishedAt ?? now;
		if (other.startedAt <= now && otherEnd >= worker.startedAt) {
			for (const p of other.editedFiles) {
				siblingClaimed.add(p);
			}
		}
	}
	return changedPaths.filter((p) => worker.editedFiles.has(p) || !siblingClaimed.has(p));
}
