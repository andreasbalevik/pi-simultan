import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BackgroundCoordinator } from "../src/background-coordinator.ts";
import { TeamBoard } from "../src/team-board.ts";

function createFakeSession(handler) {
	const listeners = new Set();
	let aborted = false;
	let disposed = false;
	const prompts = [];

	const emit = (event) => {
		for (const listener of listeners) listener(event);
	};

	return {
		prompts,
		isAborted: () => aborted,
		isDisposed: () => disposed,
		session: {
			subscribe(listener) {
				listeners.add(listener);
				return () => listeners.delete(listener);
			},
			async prompt(text) {
				prompts.push(text);
				await handler(text, emit);
			},
			async abort() {
				aborted = true;
			},
			dispose() {
				disposed = true;
			},
		},
	};
}

function makeAssistantMessage(text) {
	return {
		role: "assistant",
		content: text ? [{ type: "text", text }] : [],
		stopReason: "stop",
	};
}

async function waitUntil(predicate, timeoutMs = 1000) {
	const start = Date.now();
	while (!predicate()) {
		if (Date.now() - start > timeoutMs) {
			throw new Error("Timed out waiting for condition");
		}
		await new Promise((r) => setTimeout(r, 5));
	}
}

describe("BackgroundCoordinator", () => {
	const fakePi = { appendUsage() {} };

	it("processes parallel handoff and question events off the main chat without triggering main turns", async () => {
		const board = new TeamBoard();
		const g1 = board.ensureGoal({ title: "Typografi", objective: "Sjekk skala", phase: "done", needsGoalCheck: false });
		const g2 = board.ensureGoal({ title: "Bilder", objective: "Optimaliser WebP", phase: "executing", needsGoalCheck: false });
		const w2 = board.addWorker({ goalId: g2.id, role: "worker", title: "Bytt bildeformat", task: "Bytt til WebP" });

		let workerAnswer = null;
		board.enqueueAssistantQuestion({
			workerId: w2.id,
			question: "Skal vi beholde PNG-fallback?",
			options: [{ label: "Ja" }, { label: "Nei" }],
			resolve: (ans) => { workerAnswer = ans; },
		});

		const summaries = [];
		const settled = [];
		let mainTurnsTriggered = 0;

		const fake = createFakeSession(async (prompt, emit) => {
			if (prompt.includes("[Simultan handoff]")) {
				emit({ type: "message_end", message: makeAssistantMessage("Typografi oppdatert i styles.css. Ingen handling nødvendig.") });
			} else if (prompt.includes("[Simultan question]")) {
				emit({ type: "tool_execution_start", toolName: "reply_question", args: { workerId: w2.id, action: "escalate" } });
				board.escalateAssistantQuestion(w2.id, {
					why: "Valget påvirker eldre nettlesere.",
					recommendation: "Behold PNG-fallback.",
				});
				emit({ type: "tool_execution_end", toolName: "reply_question", isError: false });
				emit({ type: "message_end", message: makeAssistantMessage("Eskalerte spørsmålet til dialog.") });
			}
		});

		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			onSummary: (event, text) => summaries.push({ event, text }),
			onSettled: (event) => settled.push(event.kind),
		});

		coord.enqueue({ kind: "handoff", goalId: g1.id, title: g1.title, prompt: "[Simultan handoff] Goal 1 ferdig" });
		coord.enqueue({ kind: "question", goalId: g2.id, workerId: w2.id, title: w2.title, prompt: "[Simultan question] Worker #1" });

		await waitUntil(() => settled.length === 2 && !coord.isBusy());

		assert.equal(mainTurnsTriggered, 0);
		assert.deepEqual(settled, ["handoff", "question"]);
		assert.equal(summaries.length, 1, "dialog-handling question event must not emit a duplicate summary card");
		assert.equal(summaries[0].event.goalId, g1.id);
		assert.match(summaries[0].text, /Typografi oppdatert/);
		assert.equal(board.pendingDialogCount(), 1);
		assert.equal(board.peekDialog()?.kind, "question");
		assert.equal(workerAnswer, null);
	});

	it("uses the latest mandate when a queued handoff contains obsolete permissions", async () => {
		const board = new TeamBoard();
		const goal = board.ensureGoal({ title: "Release", objective: "Inspect", constraints: "No push", phase: "explore", needsGoalCheck: false });
		const ready = Promise.withResolvers();
		const fake = createFakeSession(() => {});
		const coord = new BackgroundCoordinator({ pi: fakePi, board, createSession: () => ready.promise, onSummary() {} });
		coord.enqueue({ kind: "handoff", goalId: goal.id, prompt: "Earlier handoff: No push" });
		board.ensureGoal({ goalId: goal.id, reviseGoal: true, title: "Release", objective: "Publish fix", constraints: "Push authorized", phase: "executing", needsGoalCheck: false });
		ready.resolve(fake.session);
		await waitUntil(() => !coord.isBusy());
		assert.match(fake.prompts[0], /^\[Current goal mandate/);
		assert.match(fake.prompts[0], /Publish fix/);
		assert.match(fake.prompts[0], /Push authorized/);
		assert.ok(fake.prompts[0].indexOf("Push authorized") < fake.prompts[0].indexOf("Earlier handoff"));
	});

	it("exposes the current communication event without attributing queued work to it", async () => {
		const gate = Promise.withResolvers();
		const fake = createFakeSession(() => gate.promise);
		const coord = new BackgroundCoordinator({ pi: fakePi, board: new TeamBoard(), createSession: async () => fake.session, onSummary() {} });
		assert.equal(coord.currentEvent(), null);
		coord.enqueue({ kind: "question", goalId: 1, prompt: "Question" });
		coord.enqueue({ kind: "handoff", goalId: 2, prompt: "Handoff" });
		assert.deepEqual(coord.currentEvent(), { kind: "question", goalId: 1 });
		assert.equal(coord.pendingCount(), 1);
		gate.resolve();
		await waitUntil(() => !coord.isBusy());
		assert.equal(coord.currentEvent(), null);
	});

	it("suppresses a Go-dialog card but never lets a silent handoff swallow the delivery", async () => {
		const board = new TeamBoard();
		const g1 = board.ensureGoal({ title: "SEO", objective: "Undersøk meta", phase: "explore", needsGoalCheck: false });
		const worker = board.addWorker({ goalId: g1.id, role: "scout", title: "Mål sidene", task: "Undersøk" });
		worker.status = "done";
		worker.summary = "Fant 3 sider.";
		const summaries = [];
		let settledCount = 0;

		const fake = createFakeSession(async (prompt, emit) => {
			if (prompt.includes("go-case")) {
				emit({ type: "tool_execution_start", toolName: "request_go", args: { goalId: g1.id } });
				emit({ type: "tool_execution_end", toolName: "request_go", isError: false });
				emit({ type: "message_end", message: makeAssistantMessage("Go-dialog er lagt i kø.") });
			} else {
				emit({ type: "message_end", message: makeAssistantMessage("SILENT") });
			}
		});

		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			onSummary: (event, text) => summaries.push({ event, text }),
			onSettled: () => { settledCount++; },
		});

		coord.enqueue({ kind: "handoff", goalId: g1.id, title: g1.title, prompt: "go-case" });
		coord.enqueue({ kind: "handoff", goalId: g1.id, title: g1.title, prompt: "silent-case" });

		await waitUntil(() => settledCount === 2 && !coord.isBusy());

		assert.equal(summaries.length, 1);
		assert.equal(summaries[0].event.kind, "handoff");
		assert.match(summaries[0].text, /finished/);
		assert.match(summaries[0].text, /Fant 3 sider\./);
	});

	it("escalates unanswered worker questions automatically if the coordinator finishes or fails without replying", async () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({ title: "Deploy", objective: "Publiser", phase: "executing", needsGoalCheck: false });
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Bygg", task: "Bygg side" });

		board.enqueueAssistantQuestion({
			workerId: w.id,
			question: "Skal vi overskrive produksjonsdata?",
			options: [{ label: "Ja" }, { label: "Nei" }],
			resolve: () => {},
		});

		const errors = [];
		let settled = 0;
		const fake = createFakeSession(async () => {
			throw new Error("provider timeout");
		});

		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			onSummary: () => {},
			onError: (_ev, msg) => errors.push(msg),
			onSettled: () => { settled++; },
		});

		coord.enqueue({ kind: "question", goalId: g.id, workerId: w.id, prompt: "[Simultan question] #1" });
		await waitUntil(() => settled === 1 && !coord.isBusy());

		assert.deepEqual(errors, ["provider timeout"]);
		assert.equal(board.pendingAssistantQuestions().length, 0);
		assert.equal(board.pendingDialogCount(), 1);
		assert.equal(board.peekDialog()?.kind, "question");
	});

	it("suppresses summary cards when a decision dispatches background workers", async () => {
		const board = new TeamBoard();
		const summaries = [];
		let settledCount = 0;

		const fake = createFakeSession(async (_prompt, emit) => {
			emit({ type: "tool_execution_start", toolName: "dispatch_worker", args: { role: "worker", title: "Sync json-ld" } });
			emit({ type: "tool_execution_end", toolName: "dispatch_worker", isError: false });
			emit({ type: "message_end", message: makeAssistantMessage("Starter arbeidere.") });
		});

		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			onSummary: (event, text) => summaries.push({ event, text }),
			onSettled: () => { settledCount++; },
		});

		coord.enqueue({
			kind: "decision",
			goalId: 2,
			title: "Sync json-ld",
			prompt: "[Simultan decision] Sync json-ld (Goal 2)\nDirector chose: A",
		});

		await waitUntil(() => settledCount === 1 && !coord.isBusy());
		assert.equal(summaries.length, 0);
	});

	it("aborts active work, clears queued events, and disposes the session on stop", async () => {
		const board = new TeamBoard();
		let releasePrompt;
		const promptStarted = new Promise((resolve) => {
			releasePrompt = resolve;
		});

		let blockResolve;
		const blocked = new Promise((resolve) => {
			blockResolve = resolve;
		});

		const fake = createFakeSession(async () => {
			releasePrompt();
			await blocked;
		});

		const summaries = [];
		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			onSummary: (ev, text) => summaries.push({ ev, text }),
		});

		coord.enqueue({ kind: "handoff", goalId: 1, prompt: "first" });
		coord.enqueue({ kind: "handoff", goalId: 2, prompt: "second" });
		await promptStarted;

		const stopPromise = coord.stop();
		blockResolve();
		await stopPromise;

		assert.equal(fake.isAborted(), true);
		assert.equal(fake.isDisposed(), true);
		assert.equal(coord.isBusy(), false);
		assert.equal(coord.pendingCount(), 0);
		assert.equal(fake.prompts.length, 1);
		assert.equal(summaries.length, 0);
	});

	it("prepends recent director chat context to background coordinator prompts when available", async () => {
		const board = new TeamBoard();
		let settled = 0;
		const fake = createFakeSession(async (_prompt, emit) => {
			emit({ type: "message_end", message: makeAssistantMessage("SILENT") });
		});

		const coord = new BackgroundCoordinator({
			pi: fakePi,
			board,
			createSession: async () => fake.session,
			getDirectorContext: () => "- Director: Stopp roadmap-arbeideren\n- Stopped #3 (Roadmap)",
			onSummary: () => {},
			onSettled: () => { settled++; },
		});

		coord.enqueue({ kind: "handoff", goalId: 2, prompt: "[Simultan handoff] Goal 2" });
		await waitUntil(() => settled === 1 && !coord.isBusy());

		assert.equal(fake.prompts.length, 1);
		assert.match(fake.prompts[0], /\[Read-only director actions/);
		assert.match(fake.prompts[0], /Stopped #3 \(Roadmap\)/);
		assert.match(fake.prompts[0], /\[Simultan handoff\] Goal 2/);
	});
});
