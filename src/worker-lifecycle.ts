import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { formatGoalBrief, type TeamBoard, type WorkerRecord } from "./team-board.ts";

type WorkerSession = Pick<AgentSession, "abort" | "prompt">;

export async function stopWorkers(workers: WorkerRecord[]): Promise<WorkerRecord[]> {
	const results = await Promise.allSettled(workers.map(async worker => worker.abort?.()));
	return workers.filter((worker, i) => results[i].status === "rejected" || worker.status !== "stopped");
}

export function runWorkerSession(
	board: TeamBoard,
	worker: WorkerRecord,
	prepare: (signal: AbortSignal, record: (message: AssistantMessage) => void) => Promise<WorkerSession>,
): Promise<void> {
	const stop = new AbortController();
	let session: WorkerSession | undefined;
	let abortFailed = false;

	worker.abort = async () => {
		stop.abort();
		try {
			await session?.abort();
			abortFailed = false;
		} catch (err) {
			abortFailed = true;
			throw err;
		}
		await finished;
	};

	const finished = run();
	return finished;

	async function run() {
		try {
			let last: AssistantMessage | undefined;
			session = await prepare(stop.signal, message => { last = message; });
			stop.signal.throwIfAborted();
			const goal = board.getGoal(worker.goalId);
			const brief = goal && formatGoalBrief(goal);
			let prompt = worker.task;
			// Automated reviews already include the full brief in the delivery.
			if (brief && !prompt.includes(brief) && (goal.objective !== prompt || goal.constraints || goal.successCriteria)) {
				prompt = `${brief}\n\nYour task (only this contribution is authorized): ${prompt}`;
			}
			if (worker.role === "advisor" && worker.phase === "verifying") {
				prompt += "\n\nCheck the combined result against the goal and constraints. Use this first-line format only if all criteria hold: [MET] <check performed> => <observed result>. Otherwise start with [UNMET] and a failing case or [UNVERIFIED] and the missing evidence.";
			}
			await session.prompt(prompt);
			if (!abortFailed) stop.signal.throwIfAborted();

			// Pi can omit failed attempts from session.messages, leaving only earlier progress.
			if (!last) throw new Error("Missing final assistant response.");
			if (last.stopReason === "length") throw new Error("Worker response truncated at the output limit.");
			if (last.errorMessage || last.stopReason !== "stop") {
				throw new Error(last.errorMessage || `Unexpected worker termination: ${last.stopReason}.`);
			}

			const text = last.content.filter(part => part.type === "text").map(part => part.text).join("").trim();
			if (!text) throw new Error("Empty final worker response.");
			board.finishWorker(worker.id, "done", text);
		} catch (err) {
			if (stop.signal.aborted && !abortFailed) {
				board.finishWorker(worker.id, "stopped");
			} else {
				board.finishWorker(worker.id, "error", err instanceof Error ? err.message : String(err));
			}
		} finally {
			worker.abort = undefined;
		}
	}
}
