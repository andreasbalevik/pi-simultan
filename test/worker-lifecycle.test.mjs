import assert from "node:assert/strict";
import { it } from "node:test";
import { TeamBoard } from "../src/team-board.ts";
import { runWorkerSession, stopWorkers } from "../src/worker-lifecycle.ts";

function start(prepare) {
	const board = new TeamBoard();
	const worker = board.addWorker({ goalId: 1, role: "worker", title: "Check", task: "Run checks" });
	const finished = runWorkerSession(board, worker, prepare);
	return { worker, finished };
}

it("stopping during setup prevents the first prompt", async () => {
	const setup = Promise.withResolvers();
	const { worker, finished } = start(() => setup.promise);
	const stopping = stopWorkers([worker]);
	let prompted = false;
	setup.resolve({ prompt() { prompted = true; } });

	await finished;
	assert.deepEqual(await stopping, []);
	assert.equal(prompted, false);
	assert.equal(worker.status, "stopped");
});

it("stop all confirms only workers that actually stopped", async () => {
	const prompt = Promise.withResolvers();
	const ready = Promise.withResolvers();
	const { worker, finished } = start(async () => ({
		prompt() { ready.resolve(); return prompt.promise; },
		abort() { prompt.resolve(); },
	}));
	await ready.promise;
	const rejected = { status: "running", abort: async () => { throw new Error("busy"); } };
	const missing = { status: "running" };

	assert.deepEqual(await stopWorkers([worker, rejected, missing]), [rejected, missing]);
	assert.equal(worker.status, "stopped");
	await finished;
});

const text = value => [{ type: "text", text: value }];

it("an unsuccessful abort does not hide the eventual model result", async () => {
	const ready = Promise.withResolvers();
	const resume = Promise.withResolvers();
	const { worker, finished } = start(async (_, record) => ({
		async prompt() {
			ready.resolve();
			await resume.promise;
			record({ stopReason: "error", errorMessage: "provider failed", content: [] });
		},
		async abort() { throw new Error("busy"); },
	}));

	await ready.promise;
	assert.deepEqual(await stopWorkers([worker]), [worker]);
	assert.equal(worker.status, "running");
	resume.resolve();
	await finished;

	assert.equal(worker.status, "error");
	assert.equal(worker.error, "provider failed");
});

for (const [reason, content, expected] of [
	["error", [], /provider failed/],
	["aborted", [], /aborted/],
	["length", text("Partial output"), /truncated/],
	["stop", text("  "), /Empty/],
]) {
	it(`does not deliver progress instead of a final response (${reason})`, async () => {
		const { worker, finished } = start(async (_, record) => ({
			prompt() {
				record({ stopReason: "toolUse", content: text("Checking…") });
				record({ stopReason: reason, content, errorMessage: reason === "error" ? "provider failed" : undefined });
			},
		}));
		await finished;

		assert.equal(worker.status, "error");
		assert.match(worker.error, expected);
		assert.equal(worker.summary, undefined);
	});
}

it("delivers the successful response after Pi retries a failed attempt", async () => {
	const { worker, finished } = start(async (_, record) => ({
		prompt() {
			record({ stopReason: "error", content: [] });
			record({ stopReason: "stop", content: text("Checks passed") });
		},
	}));
	await finished;

	assert.equal(worker.status, "done");
	assert.equal(worker.summary, "Checks passed");
});
