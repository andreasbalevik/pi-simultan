import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentSession, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { LogFn } from "./logger.ts";
import { formatGoalBrief, type ReviewResult, type TeamBoard } from "./team-board.ts";

export type CoordinatorEventKind = "handoff" | "question" | "decision" | "go-adjust" | "checkin";

export interface CoordinatorEvent {
	kind: CoordinatorEventKind;
	goalId: number;
	workerId?: number;
	review?: ReviewResult;
	title?: string;
	prompt: string;
}

export type CoordinatorSession = Pick<AgentSession, "prompt" | "abort" | "dispose" | "subscribe">;

export interface BackgroundCoordinatorOptions {
	pi: Pick<ExtensionAPI, "appendUsage">;
	board: TeamBoard;
	createSession: () => Promise<CoordinatorSession | null>;
	getDirectorContext?: () => string;
	onSummary: (event: CoordinatorEvent, summary: string) => void;
	onError?: (event: CoordinatorEvent, error: string) => void;
	onStateChange?: () => void;
	onSettled?: (event: CoordinatorEvent) => void;
	onLog?: LogFn;
}

const DIALOG_OR_SILENT_TOOLS = new Set(["request_go", "request_decision", "reply_question"]);

function extractAssistantText(message: AssistantMessage | undefined): string {
	if (!message) return "";
	return message.content
		.filter((part): part is { type: "text"; text: string } => part.type === "text")
		.map((part) => part.text)
		.join("")
		.trim();
}

function isSilentReply(text: string): boolean {
	const cleaned = text.trim().replace(/[.!]+$/, "").toUpperCase();
	return cleaned.length === 0 || cleaned === "SILENT";
}

/**
 * Serializes background orchestration events (handoffs, worker questions, check-ins,
 * Go adjustments, and decision follow-ups) on a dedicated in-memory AgentSession so
 * the main chat session and editor input stay free.
 */
export class BackgroundCoordinator {
	private readonly opts: BackgroundCoordinatorOptions;
	private readonly queue: CoordinatorEvent[] = [];
	private session: CoordinatorSession | null = null;
	private unsubscribe: (() => void) | null = null;
	private activeEvent: CoordinatorEvent | null = null;
	private draining = false;
	private generation = 0;

	private lastAssistantMessage: AssistantMessage | undefined;
	private turnTools = new Set<string>();

	constructor(opts: BackgroundCoordinatorOptions) {
		this.opts = opts;
	}

	isBusy(): boolean {
		return this.draining || this.activeEvent !== null || this.queue.length > 0;
	}

	pendingCount(): number {
		return this.queue.length;
	}

	currentEvent(): Pick<CoordinatorEvent, "kind" | "goalId"> | null {
		return this.activeEvent ? { kind: this.activeEvent.kind, goalId: this.activeEvent.goalId } : null;
	}

	enqueue(event: CoordinatorEvent): void {
		this.queue.push(event);
		this.opts.onLog?.("bg_coordinator_enqueued", {
			kind: event.kind,
			goalId: event.goalId,
			workerId: event.workerId,
			queueDepth: this.queue.length,
		});
		this.opts.onStateChange?.();

		if (!this.draining) {
			void this.drain();
		}
	}

	async stop(): Promise<void> {
		this.generation++;
		this.queue.length = 0;
		this.activeEvent = null;

		const currentSession = this.session;
		const currentUnsub = this.unsubscribe;
		this.session = null;
		this.unsubscribe = null;

		try {
			currentUnsub?.();
		} catch {
			// Best-effort cleanup
		}

		if (currentSession) {
			try {
				await currentSession.abort();
			} catch {
				// Best-effort abort
			}
			try {
				currentSession.dispose();
			} catch {
				// Best-effort dispose
			}
		}

		this.draining = false;
		this.opts.onStateChange?.();
	}

	private async ensureSession(gen: number): Promise<CoordinatorSession | null> {
		if (this.session) return this.session;

		const created = await this.opts.createSession();

		if (gen !== this.generation || !created) {
			try {
				created?.dispose();
			} catch {
				// Stopped while starting
			}
			return null;
		}

		this.session = created;
		this.unsubscribe = created.subscribe((ev: any) => {
			if (ev.type === "tool_execution_start" && typeof ev.toolName === "string") {
				this.turnTools.add(ev.toolName);
				this.opts.onLog?.("bg_coordinator_tool_start", {
					toolName: ev.toolName,
					args: ev.args,
					eventKind: this.activeEvent?.kind,
					goalId: this.activeEvent?.goalId,
				});
			} else if (ev.type === "tool_execution_end") {
				this.opts.onLog?.("bg_coordinator_tool_end", {
					toolName: ev.toolName,
					isError: Boolean(ev.isError),
					eventKind: this.activeEvent?.kind,
					goalId: this.activeEvent?.goalId,
				});
			} else if (ev.type === "message_end" && ev.message?.role === "assistant") {
				const msg = ev.message as AssistantMessage;
				this.lastAssistantMessage = msg;
				if (msg.usage && msg.provider && msg.model) {
					this.opts.pi.appendUsage({
						kind: "subagent",
						provider: msg.provider,
						model: msg.model,
						usage: msg.usage,
						note: `bg-coordinator (${this.activeEvent?.kind ?? "event"})`,
					});
				}
			}
		});

		return created;
	}

	private async drain(): Promise<void> {
		if (this.draining) return;
		this.draining = true;
		const gen = this.generation;
		this.opts.onStateChange?.();

		try {
			while (gen === this.generation && this.queue.length > 0) {
				const event = this.queue.shift()!;
				this.activeEvent = event;
				this.lastAssistantMessage = undefined;
				this.turnTools.clear();
				this.opts.onStateChange?.();

				try {
					const session = await this.ensureSession(gen);
					if (!session || gen !== this.generation) break;

					this.opts.onLog?.("bg_coordinator_event_start", {
						kind: event.kind,
						goalId: event.goalId,
						workerId: event.workerId,
					});

					const directorCtx = this.opts.getDirectorContext?.().trim();
					const goal = this.opts.board.getGoal(event.goalId);
					const mandate = goal
						? `[Current goal mandate — supersedes older goal fields in this session; not a new work order.]\n${formatGoalBrief(goal)}\n\n`
						: "";
					const prompt = mandate + (directorCtx
						? `[Read-only director actions — informational only; main chat handles director messages. Do NOT dispatch or steer work based on this block.]\n${directorCtx}\n\n${event.prompt}`
						: event.prompt);
					await session.prompt(prompt);
					if (gen !== this.generation) break;

					this.escalateUnansweredQuestions(event);
					this.publishSummaryIfNeeded(event);

					this.opts.onLog?.("bg_coordinator_event_done", {
						kind: event.kind,
						goalId: event.goalId,
						tools: Array.from(this.turnTools),
					});
				} catch (err) {
					if (gen !== this.generation) break;

					this.escalateUnansweredQuestions(event);
					const message = err instanceof Error ? err.message : String(err);
					this.opts.onLog?.("bg_coordinator_event_error", {
						kind: event.kind,
						goalId: event.goalId,
						error: message,
					});
					this.opts.onError?.(event, message);
				} finally {
					this.activeEvent = null;
					this.opts.onStateChange?.();
					if (gen === this.generation) {
						this.opts.onSettled?.(event);
					}
				}
			}
		} finally {
			if (gen === this.generation) {
				this.draining = false;
				this.activeEvent = null;
				this.opts.onStateChange?.();
			}
		}
	}

	private escalateUnansweredQuestions(event: CoordinatorEvent): void {
		if (event.kind === "question" && event.workerId !== undefined) {
			if (this.opts.board.getAssistantQuestion(event.workerId)) {
				this.opts.board.escalateAssistantQuestion(event.workerId);
			}
			return;
		}

		for (const q of this.opts.board.pendingAssistantQuestions()) {
			this.opts.board.escalateAssistantQuestion(q.workerId);
		}
	}

	private publishSummaryIfNeeded(event: CoordinatorEvent): void {
		// Dialog tools already present their own UI; never duplicate them as a summary card.
		for (const tool of this.turnTools) {
			if (DIALOG_OR_SILENT_TOOLS.has(tool)) return;
		}

		// Check-ins and Go adjustments are internal coordination unless they explicitly failed.
		if (event.kind === "question" || event.kind === "go-adjust") return;

		// If a decision already dispatched or steered workers, let the live bar + spawn card speak for themselves.
		if (event.kind === "decision" && (this.turnTools.has("dispatch_worker") || this.turnTools.has("steer_worker"))) return;

		// If a check-in only steered silently, keep chat quiet.
		if (event.kind === "checkin" && !this.turnTools.has("stop_worker")) return;

		let summary = extractAssistantText(this.lastAssistantMessage);

		if (isSilentReply(summary)) {
			// A handoff is the delivery itself: a silent coordinator must never swallow it.
			if (event.kind !== "handoff") return;

			summary = this.fallbackHandoffSummary(event);
		}

		this.opts.onSummary(event, summary);
	}

	private fallbackHandoffSummary(event: CoordinatorEvent): string {
		const goal = this.opts.board.getGoal(event.goalId);
		const title = event.title ?? goal?.title ?? "Background update";
		const finished = this.opts.board
			.workersForGoal(event.goalId)
			.filter((w) => w.status !== "running" && w.status !== "waiting");
		const lines = finished.map((w) => {
			const edited = w.editedFiles.size > 0 ? ` | edited: ${Array.from(w.editedFiles).join(", ")}` : "";
			const detail = w.summary ? `: ${w.summary.split("\n")[0].slice(0, 180)}` : w.error ? `: ${w.error}` : "";

			return `- #${w.id} [${w.role}] ${w.title} (${w.status}${edited})${detail}`;
		});

		return [`Goal "${title}" finished.`, ...lines].join("\n").slice(0, 1200);
	}
}
