import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
	Editor,
	type EditorTheme,
	Key,
	matchesKey,
	truncateToWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { ROLE_DEFINITIONS } from "./config.ts";
import type {
	GoDecision,
	PendingDialog,
	PendingGoDialog,
	PendingQuestionDialog,
	TeamBoard,
} from "./team-board.ts";

export type DialogOutcome =
	| { kind: "question"; answered: true; answer: string }
	| { kind: "go"; answered: true; choice: GoDecision }
	| { kind: "question" | "go"; answered: false };

// Keep the choices visible when the explanation needs several pages.
function dialogPage() {
	let offset = 0;
	let size = 1;
	let last = 0;
	return {
		scroll(data: string) {
			if (matchesKey(data, Key.tab) && last > 0) offset = offset >= last ? 0 : offset + size;
			else if (matchesKey(data, Key.pageDown)) offset += size;
			else if (matchesKey(data, Key.pageUp)) offset -= size;
			else return false;
			return true;
		},
		render(lines: string[], actions: number, width: number, rows: number) {
			const footer = lines.splice(actions);
			size = Math.max(1, rows - 8 - footer.length);
			last = Math.max(0, lines.length - size);
			offset = Math.max(0, Math.min(offset, last));
			const page = lines.slice(offset, offset + size);
			if (lines.length > size) page.push(`  Tab: more background (${offset + 1}–${offset + page.length}/${lines.length})`);
			return [...page, ...footer].map(line => truncateToWidth(line, width));
		},
	};
}

function makeEditorTheme(theme: ExtensionContext["ui"]["theme"]): EditorTheme {
	return {
		borderColor: (s) => theme.fg("accent", s),
		selectList: {
			selectedPrefix: (t) => theme.fg("accent", t),
			selectedText: (t) => theme.fg("accent", t),
			description: (t) => theme.fg("muted", t),
			scrollInfo: (t) => theme.fg("dim", t),
			noMatch: (t) => theme.fg("warning", t),
		},
	};
}

export async function showSimultanDialog(
	ctx: ExtensionContext,
	item: PendingDialog,
	board: TeamBoard,
): Promise<DialogOutcome> {
	if (ctx.mode !== "tui") {
		return { kind: item.kind, answered: false };
	}

	if (item.kind === "question") {
		return await showQuestionDialog(ctx, item, board);
	}
	return await showGoDialog(ctx, item, board);
}

async function showQuestionDialog(
	ctx: ExtensionContext,
	item: PendingQuestionDialog,
	board: TeamBoard,
): Promise<DialogOutcome> {
	const queueCount = board.pendingDialogCount();
	const hasOptions = item.options.length > 0;
	const choices = [
		...item.options.map((o) => ({ label: o.label, description: o.description, isCustom: false })),
		{ label: "Write custom answer…", description: undefined, isCustom: true },
	];

	return await ctx.ui.custom<DialogOutcome>((tui, theme, _kb, done) => {
		let selectedIdx = 0;
		let editMode = !hasOptions;
		const page = dialogPage();
		const editor = new Editor(tui, makeEditorTheme(theme));

		editor.onSubmit = (value) => {
			const trimmed = value.trim();
			if (trimmed) {
				done({ kind: "question", answered: true, answer: trimmed });
				return;
			}
			if (hasOptions) {
				editMode = false;
				editor.setText("");
				refresh();
			}
		};

		function refresh() {
			tui.requestRender();
		}

		function handleInput(data: string) {
			if (page.scroll(data)) return refresh();
			if (editMode) {
				if (matchesKey(data, Key.escape)) {
					if (hasOptions) {
						editMode = false;
						editor.setText("");
						refresh();
					} else {
						done({ kind: "question", answered: false });
					}
					return;
				}
				editor.handleInput(data);
				refresh();
				return;
			}

			if (matchesKey(data, Key.escape)) {
				done({ kind: "question", answered: false });
				return;
			}
			if (matchesKey(data, Key.up)) {
				selectedIdx = Math.max(0, selectedIdx - 1);
				refresh();
				return;
			}
			if (matchesKey(data, Key.down)) {
				selectedIdx = Math.min(choices.length - 1, selectedIdx + 1);
				refresh();
				return;
			}
			if (matchesKey(data, Key.enter)) {
				const chosen = choices[selectedIdx];
				if (chosen?.isCustom) {
					editMode = true;
					refresh();
				} else if (chosen) {
					done({ kind: "question", answered: true, answer: chosen.label });
				}
			}
		}

		function render(width: number): string[] {
			const safeW = Math.max(12, width);
			const innerW = safeW - 4;
			const lines: string[] = [];

			const border = (s: string) => theme.fg("warning", s);
			lines.push(border("─".repeat(safeW)));

			const queueBadge = queueCount > 1 ? theme.fg("warning", ` (1 of ${queueCount})`) : "";
			lines.push(theme.fg("warning", `  #${item.workerId} · ${item.workerTitle}${queueBadge}`));
			lines.push(...wrapTextWithAnsi(theme.fg("text", item.question.trim()), innerW));
			const selected = choices[selectedIdx];
			if (selected.label.length > innerW - 6) lines.push(...wrapTextWithAnsi(selected.label, innerW));
			if (selected.description) lines.push(...wrapTextWithAnsi(theme.fg("muted", selected.description), innerW));
			if (item.context?.trim()) lines.push(...wrapTextWithAnsi(theme.fg("muted", item.context.trim()), innerW));

			const actions = lines.length;
			if (!editMode) {
				const start = Math.max(0, selectedIdx - 4);
				for (let i = start; i < Math.min(choices.length, start + 5); i++) {
					const line = `${i + 1}. ${choices[i].label}`;
					lines.push(i === selectedIdx ? theme.fg("accent", `  ❯ ${line}`) : `    ${line}`);
				}
			} else {
				lines.push(`  ${theme.fg("accent", `Your reply to #${item.workerId}:`)}`);
				for (const edLine of editor.render(innerW)) {
					lines.push(`  ${edLine}`);
				}
			}

			lines.push("");
			const hint = editMode
				? hasOptions
					? "Enter: send reply  ·  Esc: back to options"
					: "Enter: send reply  ·  Esc: defer (Ctrl+Q later)"
				: "↑↓: select  ·  Enter: send reply  ·  Esc: defer (Ctrl+Q later)";
			lines.push(`  ${theme.fg("dim", hint)}`);
			lines.push(border("─".repeat(safeW)));

			return page.render(lines, actions, width, tui.terminal.rows);
		}

		return { render, invalidate() {}, handleInput };
	});
}

async function showGoDialog(
	ctx: ExtensionContext,
	item: PendingGoDialog,
	board: TeamBoard,
): Promise<DialogOutcome> {
	const queueCount = board.pendingDialogCount();
	const stepWord = item.proposedSteps.length === 1 ? "step" : "steps";
	const options = [
		{ id: "run", label: `Run execution (${item.proposedSteps.length} ${stepWord})` },
		{ id: "run_check", label: "Run execution + quick goal check (advisor) afterwards" },
		{ id: "explore", label: "Explore more first (write what to check…)" },
		{ id: "adjust", label: "Adjust plan (write your guidance…)" },
		{ id: "cancel", label: "Cancel goal (do not edit code)" },
	] as const;

	return await ctx.ui.custom<DialogOutcome>((tui, theme, _kb, done) => {
		let selectedIdx = 0;
		let editKind: "explore" | "adjust" | null = null;
		const page = dialogPage();
		const editor = new Editor(tui, makeEditorTheme(theme));

		editor.onSubmit = (value) => {
			const trimmed = value.trim();
			if (!trimmed) {
				editKind = null;
				editor.setText("");
				refresh();
				return;
			}
			if (editKind === "explore") {
				done({ kind: "go", answered: true, choice: { action: "explore_more", instruction: trimmed } });
			} else {
				done({ kind: "go", answered: true, choice: { action: "adjust", instruction: trimmed } });
			}
		};

		function refresh() {
			tui.requestRender();
		}

		function handleInput(data: string) {
			if (page.scroll(data)) return refresh();
			if (editKind) {
				if (matchesKey(data, Key.escape)) {
					editKind = null;
					editor.setText("");
					refresh();
					return;
				}
				editor.handleInput(data);
				refresh();
				return;
			}

			if (matchesKey(data, Key.escape)) {
				done({ kind: "go", answered: false });
				return;
			}
			if (matchesKey(data, Key.up)) {
				selectedIdx = Math.max(0, selectedIdx - 1);
				refresh();
				return;
			}
			if (matchesKey(data, Key.down)) {
				selectedIdx = Math.min(options.length - 1, selectedIdx + 1);
				refresh();
				return;
			}
			if (matchesKey(data, Key.enter)) {
				const opt = options[selectedIdx];
				if (!opt) return;
				if (opt.id === "run") {
					done({ kind: "go", answered: true, choice: { action: "run", withGoalCheck: false } });
				} else if (opt.id === "run_check") {
					done({ kind: "go", answered: true, choice: { action: "run", withGoalCheck: true } });
				} else if (opt.id === "explore") {
					editKind = "explore";
					refresh();
				} else if (opt.id === "adjust") {
					editKind = "adjust";
					refresh();
				} else if (opt.id === "cancel") {
					done({ kind: "go", answered: true, choice: { action: "cancel" } });
				}
			}
		}

		function render(width: number): string[] {
			const safeW = Math.max(12, width);
			const innerW = safeW - 4;
			const lines: string[] = [];

			const border = (s: string) => theme.fg("accent", s);
			lines.push(border("─".repeat(safeW)));

			const queueBadge = queueCount > 1 ? theme.fg("warning", ` (1 of ${queueCount})`) : "";
			const header = `${theme.fg("accent", "🚦 READY TO EXECUTE")}  ${theme.fg("text", `Goal ${item.goalId}: ${item.goalTitle}`)}${queueBadge}`;
			lines.push(...wrapTextWithAnsi(`  ${header}`, safeW));
			lines.push("");

			if (item.proposedSteps.length > 0) {
				lines.push(`  ${theme.fg("muted", "Proposed execution:")}`);
				for (const step of item.proposedSteps) {
					const icon = ROLE_DEFINITIONS[step.role]?.icon ?? "🛠";
					for (const w of wrapTextWithAnsi(theme.fg("text", `• ${icon} ${step.role}: ${step.title}`), innerW - 2)) {
						lines.push(`    ${w}`);
					}
				}
				lines.push("");
			}
			if (item.findings.length > 0) {
				lines.push(`  ${theme.fg("muted", "Exploration findings:")}`);
				for (const f of item.findings.slice(0, 5)) {
					for (const w of wrapTextWithAnsi(theme.fg("text", `• ${f}`), innerW - 2)) {
						lines.push(`    ${w}`);
					}
				}
				lines.push("");
			}

			if (item.pushback?.trim()) {
				lines.push(`  ${theme.fg("warning", "Recommendation:")}`);
				for (const w of wrapTextWithAnsi(theme.fg("warning", item.pushback.trim()), innerW - 2)) {
					lines.push(`    ${w}`);
				}
				lines.push("");
			}

			const actions = lines.length;
			if (!editKind) {
				for (let i = 0; i < options.length; i++) {
					const opt = options[i];
					const isSel = i === selectedIdx;
					const prefix = isSel ? theme.fg("accent", "❯ ") : "  ";
					const label = isSel ? theme.fg("accent", opt.label) : theme.fg("text", opt.label);
					lines.push(`  ${prefix}${label}`);
				}
			} else {
				const promptLabel = editKind === "explore"
					? "What should be explored more first?"
					: "How would you like to adjust the plan before execution?";
				lines.push(`  ${theme.fg("accent", promptLabel)}`);
				for (const edLine of editor.render(innerW)) {
					lines.push(`  ${edLine}`);
				}
			}

			lines.push("");
			const hint = editKind
				? "Enter: confirm  ·  Esc: back to options"
				: "↑↓: select  ·  Enter: confirm  ·  Esc: defer (Ctrl+Q later)";
			lines.push(`  ${theme.fg("dim", hint)}`);
			lines.push(border("─".repeat(safeW)));

			return page.render(lines, actions, width, tui.terminal.rows);
		}

		return { render, invalidate() {}, handleInput };
	});
}
