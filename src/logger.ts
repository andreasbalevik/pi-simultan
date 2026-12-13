import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

export type LogFn = (type: string, data?: Record<string, unknown>) => void;

function formatFileTimestamp(date: Date): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function sanitizeProjectName(cwd: string): string {
	const base = path.basename(cwd) || "session";
	const clean = base.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
	return (clean || "session").slice(0, 40);
}

/**
 * Full I/O session logger (default on; opt-out via `"logging": false` or `/simultan log off`).
 * Lazily creates `~/.pi/agent/simultan-logs/<timestamp>_<project>_<id>.jsonl` on first write when enabled.
 */
export class SessionLogger {
	private readonly logDir: string;
	private readonly cwd: string;
	private enabled: boolean;
	private filePath: string | null = null;

	constructor(agentDir: string, cwd: string, enabled: boolean) {
		this.logDir = path.join(agentDir, "simultan-logs");
		this.cwd = cwd;
		this.enabled = enabled;
	}

	isEnabled(): boolean {
		return this.enabled;
	}

	getFilePath(): string | null {
		return this.filePath;
	}

	setEnabled(next: boolean): void {
		if (this.enabled === next) return;
		if (next) {
			this.enabled = true;
			this.log("logging_enabled", { cwd: this.cwd });
		} else {
			this.log("logging_disabled", {});
			this.enabled = false;
		}
	}

	log(type: string, data: Record<string, unknown> = {}): void {
		if (!this.enabled) return;
		try {
			if (!this.filePath) {
				fs.mkdirSync(this.logDir, { recursive: true, mode: 0o700 });
				const id = crypto.randomBytes(3).toString("hex");
				const name = `${formatFileTimestamp(new Date())}_${sanitizeProjectName(this.cwd)}_${id}.jsonl`;
				this.filePath = path.join(this.logDir, name);
			}
			const record = { ts: new Date().toISOString(), type, ...data };
			fs.appendFileSync(this.filePath, `${JSON.stringify(record)}\n`, { encoding: "utf8", mode: 0o600 });
		} catch {
			// Logging must never break Pi or worker execution
		}
	}
}
