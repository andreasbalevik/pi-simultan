import assert from "node:assert/strict";
import { it } from "node:test";
import { scoutToolGuard } from "../src/scout-tools.ts";

it("caps scout shell lookups at 30 seconds and preserves tighter limits", () => {
	let guard;
	scoutToolGuard({ on(name, handler) { assert.equal(name, "tool_call"); guard = handler; } });
	for (const [timeout, expected] of [[undefined, 30], [300, 30], [5, 5], [0, 30], [-1, 30], [Infinity, 30]]) {
		const input = { command: "rg release src", timeout };
		guard({ toolName: "bash", input });
		assert.equal(input.timeout, expected);
		assert.equal(input.command, "rg release src");
	}
	const input = { path: "src/config.ts" };
	guard({ toolName: "read", input });
	assert.deepEqual(input, { path: "src/config.ts" });
});
