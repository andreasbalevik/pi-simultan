import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { buildCoordinatorTools, defaultConfig, loadSimultanConfig, parseModelSpec, ROLE_DEFINITIONS } from "../src/config.ts";
import { SessionLogger } from "../src/logger.ts";
import {
	CHECKIN_COOLDOWN_MS,
	CHECKIN_MIN_STEPS,
	CHECKIN_RUNTIME_MS,
	CHECKIN_STALEMATE_LIMIT,
	CHECKIN_TOOL_STUCK_MS,
	describeBashActivity,
	detectCheckInReason,
	diffGitDirtyFiles,
	formatCompactTokens,
	formatGoalHandoff,
	formatWorkerCheckIn,
	HANDOFF_INLINE_MAX_CHARS,
	isTempPath,
	parseCheckInVerdict,
	parseGitStatusPorcelain,
	parseQuickShortcut,
	shouldDirectSteerCheckIn,
	snapshotGitDirtyFiles,
	TeamBoard,
	workerStatusLabel,
} from "../src/team-board.ts";

describe("config", () => {
	it("uses expected defaults and merges global + project overrides", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simultan-cfg-"));
		const agentDir = path.join(tmp, "agent");
		const cwd = path.join(tmp, "proj");
		fs.mkdirSync(agentDir, { recursive: true });
		fs.mkdirSync(path.join(cwd, ".pi"), { recursive: true });

		fs.writeFileSync(
			path.join(agentDir, "simultan.json"),
			JSON.stringify({
				enabledByDefault: true,
				roles: { scout: { model: "azure-digdir/flash", reasoning: "minimal" } },
			}),
		);
		fs.writeFileSync(
			path.join(cwd, ".pi", "simultan.json"),
			JSON.stringify({
				roles: { advisor: { thinkingLevel: "xhigh" } },
			}),
		);

		const cfg = loadSimultanConfig(cwd, agentDir);
		assert.equal(cfg.enabledByDefault, true);
		assert.equal(cfg.logging, true);
		assert.equal(cfg.roles.scout.model, "azure-digdir/flash");
		assert.equal(cfg.roles.scout.thinkingLevel, "minimal");
		assert.equal(cfg.roles.worker.thinkingLevel, defaultConfig().roles.worker.thinkingLevel);
		assert.equal(cfg.roles.advisor.thinkingLevel, "xhigh");
	});

	it("parses provider/id and bare id model specs", () => {
		assert.deepEqual(parseModelSpec("azure-digdir/azure:gpt-6.1-terra"), {
			provider: "azure-digdir",
			id: "azure:gpt-6.1-terra",
		});
		assert.deepEqual(parseModelSpec("gpt-5"), { id: "gpt-5" });
	});

	it("keeps fast read-only tools for the coordinator and excludes bash/edit/write/present_brief", () => {
		const tools = buildCoordinatorTools(["read", "bash", "edit", "write", "grep", "find", "ls", "web_search"]);
		assert.deepEqual(tools.slice(0, 4), ["read", "grep", "find", "ls"]);
		assert.ok(tools.includes("dispatch_worker"));
		assert.ok(tools.includes("request_decision"));
		assert.equal(tools.includes("present_brief"), false);
		assert.equal(tools.includes("bash"), false);
		assert.equal(tools.includes("edit"), false);
		assert.equal(tools.includes("write"), false);
		assert.equal(tools.includes("web_search"), false);
		assert.ok(ROLE_DEFINITIONS.scout.tools.includes("codemode"));
		assert.equal(ROLE_DEFINITIONS.worker.icon, "🔧");
	});
});

describe("TeamBoard", () => {
	it("detects file overlap once per worker pair + file when editing", () => {
		const board = new TeamBoard();
		const goal = board.ensureGoal({
			title: "Auth",
			objective: "Fix refresh",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w1 = board.addWorker({ goalId: goal.id, role: "worker", title: "W1", task: "t1" });
		const w2 = board.addWorker({ goalId: goal.id, role: "worker", title: "W2", task: "t2" });

		assert.deepEqual(board.recordFileTouch(w1.id, "src/auth.ts", false), []);
		const overlaps = board.recordFileTouch(w2.id, "src/auth.ts", true);
		assert.equal(overlaps.length, 1);
		assert.equal(overlaps[0].id, w1.id);

		// Second edit on same file does not spam
		assert.deepEqual(board.recordFileTouch(w2.id, "src/auth.ts", true), []);

		// Read-only scout reading the same file does NOT receive an edit-overlap warning
		const scout = board.addWorker({ goalId: goal.id, role: "scout", title: "Inspect", task: "read" });
		board.recordFileTouch(scout.id, "/repo/src/auth.ts", false, "/repo");
		assert.ok(scout.touchedFiles.has("src/auth.ts"));
		assert.deepEqual(board.recordFileTouch(w2.id, "/repo/src/auth.ts", true, "/repo"), []);
	});

	it("auto-splits conflicting phases into a new goal and hands off only newly finished workers", () => {
		const board = new TeamBoard();
		const g1 = board.ensureGoal({
			title: "FB PoC",
			objective: "Build PoC",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w1 = board.addWorker({ goalId: g1.id, phase: "executing", role: "worker", title: "Core", task: "build" });

		// Attempting to attach an explore scout to a goal with an active executing worker creates a new Goal
		const g2 = board.ensureGoal({
			goalId: g1.id,
			title: "Explore friends",
			objective: "Explore",
			phase: "explore",
			needsGoalCheck: false,
		});
		assert.notEqual(g2.id, g1.id);
		assert.equal(g2.phase, "explore");

		// Round 1 finishes and gets marked handed off
		board.finishWorker(w1.id, "done", "Round 1 done");
		assert.equal(board.clearFinished(), 0, "retain results until the independent review finishes");
		const firstBatch = board.unhandedFinishedWorkersForGoal(g1.id);
		assert.equal(firstBatch.length, 1);
		board.markWorkersHandedOff(firstBatch);
		assert.equal(board.unhandedFinishedWorkersForGoal(g1.id).length, 0);

		// Round 2 attaches to g1 after round 1 is done; only round 2 appears in the next handoff
		board.setGoalPhase(g1.id, "done");
		const g1Again = board.ensureGoal({
			goalId: g1.id,
			title: "FB PoC",
			objective: "Add comments",
			phase: "executing",
			needsGoalCheck: false,
		});
		assert.equal(g1Again.id, g1.id);
		const w2 = board.addWorker({ goalId: g1.id, phase: "executing", role: "worker", title: "Comments", task: "comments" });
		board.finishWorker(w2.id, "done", "Round 2 done");

		const secondBatch = board.unhandedFinishedWorkersForGoal(g1.id);
		assert.equal(secondBatch.length, 1);
		assert.equal(secondBatch[0].id, w2.id);
		assert.equal(board.clearFinished(), 1);
		assert.deepEqual(board.workersForGoal(g1.id), [w2]);
	});

	it("starts the requested review once, only for successful work while enabled", () => {
		for (const [status, enabled, requested, expected] of [
			["done", true, true, true],
			["error", true, true, false],
			["stopped", true, true, false],
			["done", false, true, false],
			["done", true, false, false],
		]) {
			const board = new TeamBoard();
			const goal = board.ensureGoal({ title: "Feed", objective: "Build feed", phase: "executing", needsGoalCheck: requested });
			const worker = board.addWorker({ goalId: goal.id, role: "worker", title: "UI", task: "Render" });
			board.finishWorker(worker.id, status);

			assert.equal(board.startGoalCheck(goal, [worker], enabled), expected);
			assert.equal(goal.phase, expected ? "verifying" : "executing");
			assert.equal(board.startGoalCheck(goal, [worker], true), false);
		}
	});

	it("queues, defers, and resolves questions and Go dialogs cleanly", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Cache",
			objective: "Add TTL cache",
			phase: "explore",
			needsGoalCheck: true,
		});
		const w = board.addWorker({ goalId: g.id, role: "scout", title: "Recon", task: "inspect" });

		let receivedAnswer = "";
		const q = board.enqueueQuestion({
			workerId: w.id,
			question: "Use Redis or in-memory?",
			options: [{ label: "In-memory" }],
			resolve: (ans) => { receivedAnswer = ans; },
		});
		assert.ok(q);
		assert.equal(w.status, "waiting");
		assert.equal(board.pendingDialogCount(), 1);

		let goChoice = null;
		const go = board.enqueueGoDialog({
			goalId: g.id,
			findings: ["Found existing cache.ts"],
			proposedSteps: [{ role: "worker", title: "Wire cache", task: "Wire cache.ts" }],
			resolve: (c) => { goChoice = c; },
		});
		assert.ok(go);
		assert.equal(board.pendingDialogCount(), 2);

		board.deferDialog(q.id);
		assert.equal(board.peekDialog()?.id, go.id);
		assert.equal(board.peekAutoDialog()?.id, go.id);

		// Deferring the last non-deferred dialog keeps it out of auto-popup until Ctrl+Q
		board.deferDialog(go.id);
		assert.equal(board.peekAutoDialog(), undefined);
		assert.equal(board.peekDialog()?.id, q.id);

		const resolvedGo = board.resolveGo(go.id, { action: "run", withGoalCheck: true });
		assert.ok(resolvedGo);
		assert.deepEqual(goChoice, { action: "run", withGoalCheck: true });

		const resolvedQ = board.resolveQuestion(q.id, "In-memory");
		assert.ok(resolvedQ);
		assert.equal(receivedAnswer, "In-memory");
		assert.equal(w.status, "running");
		assert.equal(board.getDecisions(g.id).length, 2);
	});

	it("includes failed workers and their error reason in formatTeamSnapshot", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Init repo",
			objective: "Save VISION.md",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Save", task: "save" });
		board.finishWorker(w.id, "error", "modelRuntime missing checkAuth");
		board.setGoalPhase(g.id, "done", "No workers completed.");

		const snap = board.formatTeamSnapshot();
		assert.match(snap, /Failed workers/);
		assert.match(snap, /modelRuntime missing checkAuth/);
		assert.match(w.activity, /failed: modelRuntime/);
	});

	it("parses direct shortcuts and formats clean coordinator handoffs", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Token refresh",
			objective: "Fix 401 race",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Wrap refresh", task: "wrap" });

		assert.deepEqual(parseQuickShortcut(`#${w.id} use singleFlight`, board), {
			action: "steer",
			workerId: w.id,
			message: "use singleFlight",
		});
		assert.equal(parseQuickShortcut("#99 hello", board), null);
		assert.deepEqual(parseQuickShortcut("scout: find refreshToken", board), {
			action: "spawn",
			role: "scout",
			title: "find refreshToken",
			task: "find refreshToken",
		});

		board.recordFileTouch(w.id, "src/auth/refresh.ts", true);
		board.finishWorker(w.id, "done", "Wrapped in singleFlight and verified 3 concurrent 401 calls.");

		const handoff = formatGoalHandoff(g, [w], board);
		assert.match(handoff, /\[Simultan handoff\] Goal 1/);
		assert.match(handoff, /src\/auth\/refresh\.ts/);
		assert.match(handoff, /singleFlight/);
	});

	it("triggers threshold-based check-ins on outside writes (ignoring tmpdir), step milestones, and runtime with cooldown", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "FB PoC",
			objective: "Keep it simple",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Core", task: "build" });
		const t0 = w.startedAt;

		// Normal early work and temporary scripts in /tmp or os.tmpdir() do not trigger
		board.recordToolStep(w.id, "writing server.js");
		board.recordFileTouch(w.id, "/proj/server.js", true, "/proj");
		board.recordFileTouch(w.id, "/tmp/fb-ui-test.mjs", true, "/proj");
		board.recordFileTouch(w.id, path.join(os.tmpdir(), "verify.mjs"), true, "/proj");
		assert.equal(isTempPath("/tmp/fb-ui-test.mjs"), true);
		assert.equal(isTempPath("/other-repo/secret.ts"), false);
		assert.equal(detectCheckInReason(w, t0 + 10_000), null);

		// Writing outside both project and temp directories triggers immediately
		board.recordFileTouch(w.id, "/other-repo/secret.ts", true, "/proj");
		const outsideReason = detectCheckInReason(w, t0 + 15_000);
		assert.match(outsideReason ?? "", /outside project/i);

		// Marking check-in clears outside paths and enforces cooldown
		board.markCheckIn(w.id, t0 + 15_000);
		assert.equal(detectCheckInReason(w, t0 + 30_000), null);

		// Step milestone after cooldown triggers
		for (let i = 0; i < CHECKIN_MIN_STEPS; i++) {
			board.recordToolStep(w.id, `step ${i}`);
		}
		const stepReason = detectCheckInReason(w, t0 + 15_000 + CHECKIN_COOLDOWN_MS + 1000);
		assert.match(stepReason ?? "", /tool steps/i);
		board.markCheckIn(w.id, t0 + 15_000 + CHECKIN_COOLDOWN_MS + 1000);

		// Long runtime triggers third check-in, then max cap stops further check-ins
		const tLate = t0 + CHECKIN_RUNTIME_MS + CHECKIN_COOLDOWN_MS * 2;
		const timeReason = detectCheckInReason(w, tLate);
		assert.match(timeReason ?? "", /Running for/i);
		board.markCheckIn(w.id, tLate);
		assert.equal(detectCheckInReason(w, tLate + CHECKIN_RUNTIME_MS), null);

		// Silent evaluator verdict parsing and prompt formatting
		assert.deepEqual(parseCheckInVerdict("OK"), { action: "ok" });
		assert.deepEqual(parseCheckInVerdict("ok — looks good"), { action: "ok" });
		assert.deepEqual(parseCheckInVerdict(""), { action: "ok" });
		assert.deepEqual(parseCheckInVerdict("Worker is refactoring unrelated files."), {
			action: "intervene",
			note: "Worker is refactoring unrelated files.",
		});

		const checkInMsg = formatWorkerCheckIn(w, g, "Many tool steps", "Spinning on lint errors.");
		assert.match(checkInMsg, /\[Simultan check-in\]/);
		assert.match(checkInMsg, /Worker task: build/);
		assert.match(checkInMsg, /Evaluator note: Spinning on lint errors\./);

		// Follow-up worker under same goal gets evaluated against its own task, not the stale initial objective
		const followUp = board.addWorker({ goalId: g.id, role: "worker", title: "Amend", task: "Amend commits only" });
		const followUpMsg = formatWorkerCheckIn(followUp, g, "Many tool steps");
		assert.match(followUpMsg, /Worker task: Amend commits only/);
		assert.doesNotMatch(followUpMsg, /Keep it simple/);
	});

	it("triages worker questions through assistant before escalating to director dialog", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Feed",
			objective: "Build feed",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w1 = board.addWorker({ goalId: g.id, role: "worker", title: "UI", task: "ui" });
		const w2 = board.addWorker({ goalId: g.id, role: "worker", title: "Data", task: "data" });

		let w1Answer = "";
		board.enqueueAssistantQuestion({
			workerId: w1.id,
			question: "Should the button say Publish or Send?",
			resolve: (ans) => { w1Answer = ans; },
		});
		assert.equal(board.pendingDialogCount(), 0);
		assert.equal(board.pendingAssistantQuestions().length, 1);

		// Assistant answers minor question directly without interrupting director
		const direct = board.answerAssistantQuestion(w1.id, "Use Publish.");
		assert.ok(direct);
		assert.equal(w1Answer, "Use Publish.");
		assert.equal(w1.status, "running");
		assert.equal(board.pendingDialogCount(), 0);

		// Assistant escalates material decision to director's dialog with note
		let w2Answer = "";
		board.enqueueAssistantQuestion({
			workerId: w2.id,
			question: "Should friends be stored in a separate file?",
			context: "Affects data model",
			options: [{ label: "Yes, separate file" }, { label: "No, same file" }],
			resolve: (ans) => { w2Answer = ans; },
		});
		const escalated = board.escalateAssistantQuestion(w2.id, "Recommend same file for PoC.");
		assert.ok(escalated);
		assert.equal(board.pendingAssistantQuestions().length, 0);
		assert.equal(board.pendingDialogCount(), 1);
		assert.match(escalated.context ?? "", /Recommend same file for PoC/);

		board.resolveQuestion(escalated.id, "No, same file");
		assert.equal(w2Answer, "No, same file");
		for (const report of [board.formatTeamSnapshot(), formatGoalHandoff(g, [w1, w2], board)]) {
			assert.match(report, /Assistant.*Use Publish/);
			assert.match(report, /Director.*No, same file/);
			assert.doesNotMatch(report, /Director.*Use Publish/);
		}
	});

	it("returns calm fixed status labels independent of rapid activity updates", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Calm bar",
			objective: "No flicker",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Task", task: "do work" });
		assert.equal(workerStatusLabel(w, board), "working");

		board.updateActivity(w.id, "thinking…");
		assert.equal(workerStatusLabel(w, board), "working");

		board.enqueueAssistantQuestion({ workerId: w.id, question: "Pick one?", resolve: () => {} });
		assert.equal(workerStatusLabel(w, board), "waiting (assistant)");

		board.escalateAssistantQuestion(w.id);
		assert.equal(workerStatusLabel(w, board), "waiting (you)");

		board.finishWorker(w.id, "stopped");
		assert.equal(workerStatusLabel(w, board), "stopped");

		board.finishWorker(w.id, "error", "boom");
		assert.equal(workerStatusLabel(w, board), "failed");

		board.finishWorker(w.id, "done", "ok");
		assert.equal(workerStatusLabel(w, board), "done");
	});

	it("groups parallel workers with matching active goalTitle into one goal and keeps done goals separate", () => {
		const board = new TeamBoard();
		const g1 = board.ensureGoal({
			goalId: 99, // unknown goalId should fall back cleanly
			title: "Fjern redundante duplikater",
			objective: "Part 1",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w1 = board.addWorker({ goalId: g1.id, phase: "executing", role: "worker", title: "Del 1", task: "part 1" });

		const g2 = board.ensureGoal({
			title: "  fjern redundante duplikater  ",
			objective: "Part 2",
			phase: "executing",
			needsGoalCheck: false,
		});
		const w2 = board.addWorker({ goalId: g2.id, phase: "executing", role: "worker", title: "Del 2", task: "part 2" });

		assert.equal(g2.id, g1.id);
		assert.equal(board.activeWorkersForGoal(g1.id).length, 2);

		// Once finished and marked done, a new goal with the same title gets a new ID
		board.finishWorker(w1.id, "done", "ok 1");
		board.finishWorker(w2.id, "done", "ok 2");
		board.setGoalPhase(g1.id, "done");

		const g3 = board.ensureGoal({
			title: "Fjern redundante duplikater",
			objective: "New run",
			phase: "executing",
			needsGoalCheck: false,
		});
		assert.notEqual(g3.id, g1.id);
	});

	it("describes bash commands after leading cd prefixes without hiding the real command", () => {
		const withAnd = describeBashActivity(
			"cd /Users/andreasbalevik/Development/privat/hugo/balevikit-tailwindcss-hugo-theme && diff -u a.html b.html",
		);
		assert.match(withAnd, /\[balevikit-tailwindcss-hugo-theme\]: diff -u a\.html b\.html/);

		const withSemi = describeBashActivity(
			"cd /Users/andreasbalevik/Development/privat/hugo; for s in a b; do git -C $s status; done",
		);
		assert.match(withSemi, /\[hugo\]: for s in a b; do git -C \$s status; done/);

		const bareCd = describeBashActivity("cd /Users/andreasbalevik/Development/privat/hugo");
		assert.equal(bareCd, "running: cd /Users/andreasbalevik/Development/privat/hugo");
	});

	it("queues and resolves 3-part director decisions and rewritten question escalations", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Favicon",
			objective: "Check favicons",
			phase: "explore",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", thinkingLevel: "medium", title: "Fix", task: "fix" });
		assert.equal(w.thinkingLevel, "medium");

		// Coordinator decision dialog (why → options → recommendation)
		let chosen = "";
		const dec = board.enqueueDecisionDialog({
			goalId: g.id,
			title: "Favicon strategy",
			why: "Three sites lack a square icon.",
			options: [
				{ label: "A. Leave as is", description: "Zero work, broken icon remains." },
				{ label: "B. Add params.favicon", description: "Clean root fix, requires 6 bumps." },
			],
			recommendation: "A now — lowest cost until icons exist.",
			resolve: (ans) => { chosen = ans; },
		});
		assert.equal(board.pendingDialogCount(), 1);
		const resolvedDec = board.resolveDecision(dec.id, "A. Leave as is");
		assert.ok(resolvedDec);
		assert.equal(chosen, "A. Leave as is");
		assert.equal(board.getDecisions(g.id).length, 1);

		// Escalating a worker question with rewritten 3-part fields
		let workerReply = "";
		board.enqueueAssistantQuestion({
			workerId: w.id,
			question: "Raw technical question?",
			options: [{ label: "Raw A" }],
			resolve: (ans) => { workerReply = ans; },
		});
		const esc = board.escalateAssistantQuestion(w.id, {
			why: "Build time did not improve.",
			options: [
				{ label: "A. Revert", description: "Keep repo untouched." },
				{ label: "B. Keep", description: "One extra file, 0 ms gain." },
			],
			recommendation: "A — avoid extra code with no gain.",
		});
		assert.ok(esc);
		assert.equal(esc.why, "Build time did not improve.");
		assert.equal(esc.recommendation, "A — avoid extra code with no gain.");
		assert.equal(esc.options[0].label, "A. Revert");
		board.resolveQuestion(esc.id, "A. Revert");
		assert.equal(workerReply, "A. Revert");
	});

	it("keeps finished sibling workers visible in the live bar while their goal still has active work", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Analysis",
			objective: "Inspect repo",
			phase: "explore",
			needsGoalCheck: false,
		});
		const scout = board.addWorker({ goalId: g.id, role: "scout", thinkingLevel: "low", title: "Map", task: "map" });
		const advisor = board.addWorker({ goalId: g.id, role: "advisor", thinkingLevel: "high", title: "Review", task: "review" });

		board.finishWorker(scout.id, "done", "Mapped");
		const visible = board.visibleBarWorkers();
		assert.deepEqual(visible.map((w) => w.id), [scout.id, advisor.id]);

		board.finishWorker(advisor.id, "done", "Reviewed");
		assert.deepEqual(board.visibleBarWorkers(), []);
	});

	it("tracks git-modified and untracked files in single repos and multi-repo workspaces", () => {
		assert.deepEqual(
			parseGitStatusPorcelain(" M custom.html\n?? new-file.html\nR  old.txt -> renamed.txt\n"),
			[
				{ status: " M", filePath: "custom.html" },
				{ status: "??", filePath: "new-file.html" },
				{ status: "R ", filePath: "renamed.txt" },
			],
		);

		const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "simultan-git-"));
		const subRepo = path.join(workspace, "site-a");
		fs.mkdirSync(subRepo, { recursive: true });
		execFileSync("git", ["-C", subRepo, "init", "-q"]);
		execFileSync("git", ["-C", subRepo, "config", "user.email", "test@example.com"]);
		execFileSync("git", ["-C", subRepo, "config", "user.name", "Test"]);
		fs.writeFileSync(path.join(subRepo, "a.txt"), "v1\n");
		execFileSync("git", ["-C", subRepo, "add", "a.txt"]);
		execFileSync("git", ["-C", subRepo, "commit", "-q", "-m", "init"]);

		const before = snapshotGitDirtyFiles(workspace);
		assert.equal(before.size, 0);

		fs.writeFileSync(path.join(subRepo, "a.txt"), "v2-modified\n");
		fs.writeFileSync(path.join(subRepo, "created-via-bash.html"), "<p>hi</p>\n");
		const after = snapshotGitDirtyFiles(workspace);
		const diff = diffGitDirtyFiles(before, after).sort();
		assert.deepEqual(diff, ["site-a/a.txt", "site-a/created-via-bash.html"]);
	});

	it("spills oversized worker summaries to a file during goal handoff while keeping short summaries inline", () => {
		const spillDir = fs.mkdtempSync(path.join(os.tmpdir(), "simultan-spill-"));
		const board = new TeamBoard();
		const g = board.ensureGoal({
			title: "Spacing audit",
			objective: "Audit spacing",
			phase: "explore",
			needsGoalCheck: false,
		});
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Audit", task: "audit" });
		const huge = Array.from({ length: 200 }, (_, i) => `Row ${i + 1}: h1 mb-6 (${"x".repeat(30)})`).join("\n");
		assert.ok(huge.length > HANDOFF_INLINE_MAX_CHARS);
		board.finishWorker(w.id, "done", huge);

		const handoff = formatGoalHandoff(g, [w], board, { spillDir });
		assert.ok(handoff.length < huge.length);
		const match = handoff.match(/full report saved to ([^\s)]+)/);
		assert.ok(match, "handoff should reference the spilled report path");
		assert.equal(fs.readFileSync(match[1], "utf8"), huge);
	});

	it("detects hanging tools, gates direct check-in steers with stalemate limit, and formats live tokens", () => {
		const board = new TeamBoard();
		const g = board.ensureGoal({ title: "Media", objective: "Audit", phase: "explore", needsGoalCheck: false });
		const w = board.addWorker({ goalId: g.id, role: "worker", title: "Audit", task: "audit" });
		const t0 = w.startedAt;

		// Single hanging bash tool triggers check-in after CHECKIN_TOOL_STUCK_MS
		board.recordToolStep(w.id, "running: node audit.mjs", "bash", t0 + 1_000);
		assert.equal(detectCheckInReason(w, t0 + 1_000 + CHECKIN_TOOL_STUCK_MS - 1_000), null);
		const stuckReason = detectCheckInReason(w, t0 + 1_000 + CHECKIN_TOOL_STUCK_MS);
		assert.match(stuckReason ?? "", /Tool "bash" running for 1m30s/);

		// Hanging tools & outside edits escalate to coordinator rather than direct-steering
		assert.equal(shouldDirectSteerCheckIn(w, stuckReason ?? ""), false);
		assert.equal(shouldDirectSteerCheckIn(w, "Edited file outside project (/etc/hosts)"), false);

		// Clearing tool resets stuck check; tactical drift direct-steers up to stalemate limit
		board.clearCurrentTool(w.id);
		assert.equal(detectCheckInReason(w, t0 + 1_000 + CHECKIN_TOOL_STUCK_MS), null);
		assert.equal(shouldDirectSteerCheckIn(w, "Many tool steps (18 steps) without finishing"), true);
		w.directSteerCount = CHECKIN_STALEMATE_LIMIT;
		assert.equal(shouldDirectSteerCheckIn(w, "Many tool steps (28 steps) without finishing"), false);

		// Live token tracking + compact formatting
		board.recordTokenUsage(w.id, 142_500);
		assert.equal(w.totalTokens, 142_500);
		assert.equal(formatCompactTokens(850), "850");
		assert.equal(formatCompactTokens(1_460), "1.5k");
		assert.equal(formatCompactTokens(142_500), "143k");
		assert.equal(formatCompactTokens(4_627_894), "4.6M");
	});
});

describe("SessionLogger", () => {
	it("stays off with zero disk writes by default, and writes JSONL when enabled", () => {
		const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simultan-log-"));
		const agentDir = path.join(tmp, "agent");
		fs.mkdirSync(agentDir, { recursive: true });

		const logger = new SessionLogger(agentDir, "/tmp/demo-app", false);
		logger.log("user_input", { text: "ignored while off" });
		assert.equal(logger.getFilePath(), null);
		assert.equal(fs.existsSync(path.join(agentDir, "simultan-logs")), false);

		logger.setEnabled(true);
		logger.log("user_note", { text: "dialog felt noisy" });
		logger.setEnabled(false);
		logger.log("user_input", { text: "ignored after off" });

		const filePath = logger.getFilePath();
		assert.ok(filePath);
		const lines = fs.readFileSync(filePath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
		assert.deepEqual(
			lines.map((l) => l.type),
			["logging_enabled", "user_note", "logging_disabled"],
		);
		assert.equal(lines[1].text, "dialog felt noisy");
	});
});
