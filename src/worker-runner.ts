import * as path from "node:path";
import { fileURLToPath } from "node:url";
import type { AssistantMessage, Model } from "@earendil-works/pi-ai";
import {
	createAgentSession,
	createCodemodeExtension,
	DefaultResourceLoader,
	type ExtensionAPI,
	type ExtensionContext,
	getAgentDir,
	ModelRuntime,
	SessionManager,
	type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
	BACKGROUND_COORDINATOR_INSTRUCTIONS,
	parseModelSpec,
	ROLE_DEFINITIONS,
	type RoleName,
	type SimultanConfig,
} from "./config.ts";
import type { CoordinatorSession } from "./background-coordinator.ts";
import { runWorkerSession } from "./worker-lifecycle.ts";
import { scoutToolGuard } from "./scout-tools.ts";
import type { LogFn } from "./logger.ts";
import {
	type CheckInVerdict,
	describeBashActivity,
	type DialogOption,
	diffGitDirtyFiles,
	filterSiblingGitEdits,
	type GoalPhase,
	parseCheckInVerdict,
	snapshotGitDirtyFiles,
	type TeamBoard,
	truncate,
	type WorkerRecord,
} from "./team-board.ts";

export interface WorkerQuestionRequest {
	workerId: number;
	question: string;
	context?: string;
	options: DialogOption[];
	resolve: (answer: string) => void;
}

export interface SpawnWorkerOptions {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	board: TeamBoard;
	config: SimultanConfig;
	goalId: number;
	phase: GoalPhase;
	role: RoleName;
	title: string;
	task: string;
	onAssistantQuestion: (req: WorkerQuestionRequest) => void;
	onProgressCheck: (worker: WorkerRecord) => void;
	onWorkerFinished: (worker: WorkerRecord) => void;
	onLog?: LogFn;
}

let sharedModelRuntimePromise: Promise<ModelRuntime> | null = null;

export function getSharedModelRuntime(): Promise<ModelRuntime> {
	if (!sharedModelRuntimePromise) {
		sharedModelRuntimePromise = ModelRuntime.create();
	}
	return sharedModelRuntimePromise;
}

export async function createBackgroundCoordinatorSession(opts: {
	ctx: ExtensionContext;
	tools: ToolDefinition<any, any, any>[];
}): Promise<CoordinatorSession> {
	const { ctx, tools } = opts;
	const modelRuntime = await getSharedModelRuntime();
	const model = ctx.model
		? (modelRuntime.getModel(ctx.model.provider, ctx.model.id) ?? ctx.model)
		: undefined;
	const agentDir = getAgentDir();

	const resourceLoader = new DefaultResourceLoader({
		cwd: ctx.cwd,
		agentDir,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		systemPromptOverride: () => BACKGROUND_COORDINATOR_INSTRUCTIONS,
	});
	await resourceLoader.reload();

	const customTools = tools.map((tool) => ({
		...tool,
		defaultActive: true,
	}));

	const { session } = await createAgentSession({
		cwd: ctx.cwd,
		agentDir,
		modelRuntime,
		model,
		thinkingLevel: "medium",
		// Pi filters customTools against options.tools; list every custom tool name explicitly.
		tools: ["read", "grep", "find", "ls", ...customTools.map((t) => t.name)],
		customTools,
		resourceLoader,
		sessionManager: SessionManager.inMemory(ctx.cwd),
	});

	return session;
}

export async function resolveConfiguredModel(
	spec: string | undefined,
	ctx: ExtensionContext,
): Promise<Model<any> | undefined> {
	if (!spec) return ctx.model;
	const parsed = parseModelSpec(spec);
	const registry = ctx.modelRegistry as any;

	if (parsed.provider && typeof registry.getModel === "function") {
		const exact = registry.getModel(parsed.provider, parsed.id);
		if (exact) return exact;
	}
	if (typeof registry.getAvailable === "function") {
		const available: Model<any>[] = await registry.getAvailable();
		const match = available.find((m) =>
			parsed.provider
				? m.provider === parsed.provider && m.id === parsed.id
				: m.id === parsed.id || `${m.provider}/${m.id}` === spec,
		);
		if (match) return match;
	}
	return ctx.model;
}

function shortPath(filePath: string, cwd: string): string {
	const rel = path.relative(cwd, filePath);
	const display = rel && !rel.startsWith("..") ? rel : filePath;
	return truncate(display, 34);
}

export async function evaluateWorkerCheckIn(opts: {
	pi: ExtensionAPI;
	ctx: ExtensionContext;
	config: SimultanConfig;
	worker: WorkerRecord;
	checkInPrompt: string;
}): Promise<CheckInVerdict> {
	const { pi, ctx, config, worker, checkInPrompt } = opts;
	const modelRuntime = await getSharedModelRuntime();
	const requested = await resolveConfiguredModel(config.evaluatorModel ?? config.roles.scout.model, ctx);
	const model = requested
		? (modelRuntime.getModel(requested.provider, requested.id) ?? requested)
		: undefined;
	if (!model) {
		return { action: "intervene", note: "No evaluator model available." };
	}

	const reply = await modelRuntime.completeSimple(
		model,
		{
			systemPrompt:
				'You monitor a running background worker. Compare its recent steps and edited files against the worker task. Reply with exactly "OK" if the worker is on track. Intervene with one short sentence stating the concrete issue if it is genuinely drifting, spinning, stuck, violating scope, or if a `scout` has spent 18+ steps without wrapping up a straightforward lookup.',
			messages: [{ role: "user", content: checkInPrompt, timestamp: Date.now() }],
		},
		{ reasoning: "low", maxTokens: 600 },
	);

	if (reply.usage && reply.provider && reply.model) {
		pi.appendUsage({
			kind: "subagent",
			provider: reply.provider,
			model: reply.model,
			usage: reply.usage,
			note: `#${worker.id} check-in`,
		});
	}

	const text = reply.content
		.filter((c): c is { type: "text"; text: string } => c.type === "text")
		.map((c) => c.text)
		.join("\n")
		.trim();
	return parseCheckInVerdict(text);
}

function describeToolActivity(toolName: string, args: unknown, cwd: string): string {
	const a = args && typeof args === "object" ? (args as Record<string, unknown>) : {};
	const filePath = typeof a.path === "string" ? a.path : undefined;
	switch (toolName) {
		case "read":
			return filePath ? `reading ${shortPath(filePath, cwd)}` : "reading file";
		case "edit":
			return filePath ? `editing ${shortPath(filePath, cwd)}` : "editing file";
		case "write":
			return filePath ? `writing ${shortPath(filePath, cwd)}` : "writing file";
		case "grep":
			return typeof a.pattern === "string" ? `searching "${truncate(a.pattern, 28)}"` : "searching code";
		case "find":
			return typeof a.pattern === "string" ? `finding ${truncate(a.pattern, 30)}` : "finding files";
		case "ls":
			return filePath ? `listing ${shortPath(filePath, cwd)}` : "listing files";
		case "bash":
			return typeof a.command === "string" ? describeBashActivity(a.command) : "running command";
		case "codemode":
			return "running codemode script";
		case "team_context":
			return "checking team status";
		case "ask_assistant":
			return "asking assistant…";
		default:
			return toolName;
	}
}

function buildCustomTools(
	worker: WorkerRecord,
	board: TeamBoard,
	onAssistantQuestion: (req: WorkerQuestionRequest) => void,
): ToolDefinition[] {
	const askAssistantTool: ToolDefinition = {
		name: "ask_assistant",
		label: "Ask Assistant",
		description:
			"Ask the assistant/coordinator when an important decision, contradiction, or blocker arises. The assistant handles routine/already-decided items directly and escalates material product or architecture calls to the human director. Pauses only this worker until answered.",
		parameters: Type.Object({
			question: Type.String({ description: "Clear, direct question" }),
			context: Type.Optional(
				Type.String({ description: "Short context or why this decision matters" }),
			),
			options: Type.Optional(
				Type.Array(
					Type.Object({
						label: Type.String({ description: "Short option label" }),
						description: Type.Optional(Type.String({ description: "Tradeoff or detail" })),
					}),
					{ description: "Optional concrete choices for quick selection" },
				),
			),
		}),
		async execute(_toolCallId, params, signal) {
			if (signal?.aborted) {
				return {
					content: [{ type: "text", text: "Worker was stopped before receiving an answer." }],
					details: {},
				};
			}

			const answer = await new Promise<string>((resolve) => {
				let settled = false;
				const finish = (value: string) => {
					if (settled) return;
					settled = true;
					resolve(value);
				};

				const onAbort = () => finish("Worker was stopped before receiving an answer.");
				signal?.addEventListener("abort", onAbort, { once: true });

				onAssistantQuestion({
					workerId: worker.id,
					question: params.question,
					context: params.context,
					options: params.options ?? [],
					resolve: (val) => {
						signal?.removeEventListener("abort", onAbort);
						finish(val);
					},
				});
			});

			return {
				content: [{ type: "text", text: `Reply: ${answer}` }],
				details: { answer },
			};
		},
	};

	const teamContextTool: ToolDefinition = {
		name: "team_context",
		label: "Team Context",
		description:
			"Read a live snapshot of all active goals, other workers, touched files, and decisions so you stay coordinated with the team.",
		parameters: Type.Object({}),
		async execute() {
			return {
				content: [{ type: "text", text: board.formatTeamSnapshot(worker.id) }],
				details: {},
			};
		},
	};

	return [askAssistantTool, teamContextTool];
}

export function spawnWorker(opts: SpawnWorkerOptions): WorkerRecord {
	const {
		pi,
		ctx,
		board,
		config,
		goalId,
		phase,
		role,
		title,
		task,
		onAssistantQuestion,
		onProgressCheck,
		onWorkerFinished,
		onLog,
	} = opts;
	const roleDef = ROLE_DEFINITIONS[role];
	const roleCfg = config.roles[role];
	const thinkingLevel = roleCfg.thinkingLevel ?? roleDef.defaultThinking;
	const worker = board.addWorker({ goalId, phase, role, thinkingLevel, title, task });

	const run = async () => {
		let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
		let unsubscribe: (() => void) | undefined;
		const gitBefore = role === "worker" ? snapshotGitDirtyFiles(ctx.cwd) : null;
		let usedBash = false;
		const usageTotals = {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: 0,
		};

		const prepare = async (signal: AbortSignal, record: (message: AssistantMessage) => void) => {
			const modelRuntime = await getSharedModelRuntime();
			signal.throwIfAborted();
			const requestedModel = await resolveConfiguredModel(roleCfg.model, ctx);
			const model = requestedModel
				? (modelRuntime.getModel(requestedModel.provider, requestedModel.id) ?? requestedModel)
				: undefined;
			const agentDir = getAgentDir();
			const teamSnapshot = board.formatTeamSnapshot(worker.id);

			const extensionFactories = roleDef.tools.includes("codemode")
				? [createCodemodeExtension({ models: false })]
				: [];

			if (role === "scout") extensionFactories.push(scoutToolGuard);

			const resourceLoader = new DefaultResourceLoader({
				cwd: ctx.cwd,
				agentDir,
				noExtensions: true,
				extensionFactories,
				noSkills: true,
				additionalSkillPaths: role === "worker"
					? [fileURLToPath(new URL("./skills/simultan-developer/SKILL.md", import.meta.url))]
					: [],
				noPromptTemplates: true,
				noThemes: true,
				systemPromptOverride: () => roleDef.systemPrompt,
				appendSystemPromptOverride: () => [
					`## Live Team Snapshot (at start)\n${teamSnapshot}`,
				],
			});
			await resourceLoader.reload();
			signal.throwIfAborted();

			const created = await createAgentSession({
				cwd: ctx.cwd,
				agentDir,
				modelRuntime,
				model,
				thinkingLevel,
				tools: roleDef.tools,
				customTools: buildCustomTools(worker, board, onAssistantQuestion),
				resourceLoader,
				sessionManager: SessionManager.inMemory(ctx.cwd),
			});
			session = created.session;
			signal.throwIfAborted();

			worker.steer = async (message: string) => {
				const disposition = await created.session.steer(message);
				onLog?.("worker_steer", { workerId: worker.id, goalId, role, message, disposition });
				return disposition;
			};

			onLog?.("worker_started", {
				workerId: worker.id,
				goalId,
				phase,
				role,
				title,
				task,
				model: model ? `${model.provider}/${model.id}` : undefined,
				thinkingLevel,
			});

			unsubscribe = session.subscribe((event: any) => {
				if (event.type === "agent_start" && signal.aborted) {
					// A stop during prompt preflight can precede Pi creating the active run.
					created.session.agent.abort();
				} else if (event.type === "queue_update") {
					board.setSteeringQueued(worker.id, event.steering.length > 0);
				} else if (event.type === "tool_execution_start") {
					if (event.toolName === "bash") usedBash = true;
					onLog?.("worker_tool_start", {
						toolCallId: event.toolCallId,
						workerId: worker.id,
						goalId,
						role,
						toolName: event.toolName,
						args: event.args,
					});
					board.recordToolStep(worker.id, describeToolActivity(event.toolName, event.args, ctx.cwd), event);
					const filePath = typeof event.args?.path === "string" ? event.args.path : undefined;
					if (filePath && (event.toolName === "read" || event.toolName === "edit" || event.toolName === "write")) {
						const isEdit = event.toolName === "edit" || event.toolName === "write";
						const overlapping = board.recordFileTouch(worker.id, filePath, isEdit, ctx.cwd);
						for (const other of overlapping) {
							const note = `[Team notice] Worker #${worker.id} (${worker.role}: "${worker.title}") is ${isEdit ? "editing" : "reading"} "${shortPath(filePath, ctx.cwd)}", which you also touched. Call team_context before overwriting anything.`;
							void other.steer?.(note);
						}
					}
					onProgressCheck(worker);
				} else if (event.type === "tool_execution_update") {
					board.recordToolUpdate(worker.id, event.toolCallId);
				} else if (event.type === "tool_execution_end") {
					onLog?.("worker_tool_end", {
						toolCallId: event.toolCallId,
						workerId: worker.id,
						goalId,
						role,
						toolName: event.toolName,
						isError: Boolean(event.isError),
						result: event.result,
					});
					board.finishTool(worker.id, event.toolCallId);
				} else if (event.type === "message_start" && event.message?.role === "assistant") {
					if (worker.status === "running") {
						board.updateActivity(worker.id, "thinking…");
					}
				} else if (event.type === "message_end" && event.message) {
					const msg = event.message;
					if (msg.role === "assistant") record(msg);
					onLog?.("worker_message", {
						workerId: worker.id,
						goalId,
						role,
						messageRole: msg.role,
						content: msg.content,
					});
					if (msg.role === "assistant" && msg.usage && msg.provider && msg.model) {
						usageTotals.input += Number(msg.usage.input ?? 0);
						usageTotals.output += Number(msg.usage.output ?? 0);
						usageTotals.cacheRead += Number(msg.usage.cacheRead ?? 0);
						usageTotals.cacheWrite += Number(msg.usage.cacheWrite ?? 0);
						usageTotals.totalTokens += Number(msg.usage.totalTokens ?? 0);
						usageTotals.cost += Number(msg.usage.cost?.total ?? 0);
						board.recordTokenUsage(worker.id, usageTotals.totalTokens);
						pi.appendUsage({
							kind: "subagent",
							provider: msg.provider,
							model: msg.model,
							usage: msg.usage,
							note: `#${worker.id} ${role}: ${worker.title}`,
						});
					}
				}
			});

			board.updateActivity(worker.id, "working…");
			return session;
		};

		try {
			await runWorkerSession(board, worker, prepare);
		} finally {
			if (gitBefore && usedBash) {
				const gitAfter = snapshotGitDirtyFiles(ctx.cwd);
				const changed = diffGitDirtyFiles(gitBefore, gitAfter);
				for (const changedPath of filterSiblingGitEdits(board, worker, changed)) {
					worker.editedFiles.add(changedPath);
				}
			}
			onLog?.("worker_finished", {
				workerId: worker.id,
				goalId,
				role,
				title,
				status: worker.status,
				elapsedMs: Date.now() - worker.startedAt,
				toolCount: worker.toolCount,
				editedFiles: Array.from(worker.editedFiles),
				usage: usageTotals.totalTokens > 0 ? usageTotals : undefined,
				summary: worker.summary,
				error: worker.error,
			});
			unsubscribe?.();
			session?.dispose();
			worker.steer = undefined;
			onWorkerFinished(worker);
		}
	};

	void run();
	return worker;
}
