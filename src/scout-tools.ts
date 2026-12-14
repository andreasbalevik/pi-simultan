import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/** Scout shell lookups must yield promptly so queued steering can take effect. */
export function scoutToolGuard(pi: ExtensionAPI): void {
	pi.on("tool_call", event => {
		if (event.toolName !== "bash") return;
		const input = event.input as { timeout?: number };
		const timeout = input.timeout;
		input.timeout = typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0
			? Math.min(timeout, 30)
			: 30;
	});
}
