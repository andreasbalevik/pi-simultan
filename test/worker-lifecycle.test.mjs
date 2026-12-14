import assert from "node:assert/strict";
import { it } from "node:test";
import { formatGoalHandoff, reviewResult, TeamBoard } from "../src/team-board.ts";
import { runWorkerSession, stopWorkers } from "../src/worker-lifecycle.ts";

function start(prepare) {
	const board = new TeamBoard();
	const worker = board.addWorker({ goalId: 1, role: "worker", title: "Check", task: "Run checks" });
	const finished = runWorkerSession(board, worker, prepare);
	return { worker, finished };
}

it("keeps the goal and constraints separate from each task through Go and independent review", async () => {
	const board = new TeamBoard();
	const brief = {
		title: "Theme",
		objective: "Maintain the shared header once",
		constraints: "Keep the local logos",
		successCriteria: "Compare both rendered headers",
	};
	const goal = board.ensureGoal({ ...brief, phase: "explore", needsGoalCheck: false });
	const prompts = [];

	async function run(role, task, response) {
		const worker = board.addWorker({ goalId: goal.id, role, title: role, task });
		await runWorkerSession(board, worker, async (_, record) => ({
			prompt(input) {
				prompts.push(input);
				record({ stopReason: "stop", content: text(response) });
			},
		}));
		assert.equal(worker.task, task);
		return worker;
	}

	const scout = await run("scout", "Find header copies", "Two copies");
	board.markWorkersHandedOff([scout]);
	const go = board.enqueueGoDialog({
		goalId: goal.id, findings: [scout.summary], proposedSteps: [{ role: "worker", title: "Move", task: "Move header" }],
		resolve(choice) { goal.needsGoalCheck = choice.withGoalCheck; },
	});
	board.resolveGo(go.id, { action: "run", withGoalCheck: true });
	const sibling = board.ensureGoal({ ...brief, objective: "Move header", phase: "executing", needsGoalCheck: false });
	assert.equal(sibling.id, goal.id);

	const worker = await run("worker", "Move header", "Both sites built");
	assert.equal(board.startGoalCheck(goal, [worker], true), true);
	const advisor = await run("advisor", "Check the result", "[UNMET] Second site lost its logo");
	const handoff = formatGoalHandoff(goal, [worker, advisor], board);

	for (const message of [...prompts, handoff, board.formatTeamSnapshot()]) {
		assert.ok(message.includes(brief.objective));
		assert.ok(message.includes(brief.constraints));
		assert.ok(message.includes(brief.successCriteria));
	}
	assert.match(prompts[0], /Find header copies/);
	assert.match(prompts[1], /Move header/);
	assert.doesNotMatch(prompts[1], /Find header copies/);
	assert.match(prompts[2], /\[MET\]/);
	assert.equal(advisor.status, "done");
	assert.equal(reviewResult([worker, advisor]), "unmet");
	assert.match(handoff, /Independent check: unmet/);
});

it("only marks a complete set of explicit, supported Advisor verdicts as verified", () => {
	const pass = { role: "advisor", phase: "verifying", status: "done", summary: "[MET] Compared both rendered headers => empty diffs" };
	const unchecked = { ...pass, summary: "Looks fine" };
	const fail = { ...pass, summary: "[UNMET] Wrong logo" };

	assert.equal(reviewResult([{ ...pass, role: "worker" }]), undefined);
	assert.equal(reviewResult([{ ...pass, phase: "explore" }]), undefined);
	assert.equal(reviewResult([pass]), "verified");
	assert.equal(reviewResult([pass, unchecked]), "unverified");
	assert.equal(reviewResult([{ ...pass, summary: "[MET] OK" }]), "unverified");
	assert.equal(reviewResult([pass, { ...pass, status: "error" }]), "unverified");
	assert.equal(reviewResult([pass, { ...pass, status: "stopped" }]), "unverified");
	assert.equal(reviewResult([pass, unchecked, fail]), "unmet");
});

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
