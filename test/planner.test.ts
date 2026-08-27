import { describe, expect, it } from "vitest";
import { buildPlan } from "../src/planner";
import type { LlmClient } from "../src/llm";

/** Fake client returning a canned parsed-JSON response; captures the messages sent. */
function fakeClient(response: unknown): LlmClient & { sent: unknown[] } {
	const client = {
		sent: [] as unknown[],
		chatJson: async (messages: unknown) => {
			client.sent.push(messages);
			return response;
		},
	};
	return client as unknown as LlmClient & { sent: unknown[] };
}

describe("buildPlan whitelist gate", () => {
	it("keeps only whitelisted op types and drops garbage entries", async () => {
		const client = fakeClient({
			ops: [
				{ type: "moveFile", from: "a.md", to: "b.md" },
				{ type: "runShellCommand", cmd: "rm -rf /" }, // not on the whitelist
				{ type: "eval", code: "1+1" },
				null,
				"moveFile",
				{ noType: true },
				{ type: 42 },
				{ type: "addTag", selector: { tag: "x" }, tag: "y" },
			],
			notes: "done",
		});
		const { ops, notes } = await buildPlan(client, "req", true);
		expect(ops).toEqual([
			{ type: "moveFile", from: "a.md", to: "b.md" },
			{ type: "addTag", selector: { tag: "x" }, tag: "y" },
		]);
		expect(notes).toBe("done");
	});

	it("drops deleteNote when deletions are disabled but keeps it when enabled", async () => {
		const make = () =>
			fakeClient({ ops: [{ type: "deleteNote", path: "a.md" }, { type: "createNote", path: "b" }] });
		const disabled = await buildPlan(make(), "req", false);
		expect(disabled.ops).toEqual([{ type: "createNote", path: "b" }]);
		const enabled = await buildPlan(make(), "req", true);
		expect(enabled.ops).toEqual([
			{ type: "deleteNote", path: "a.md" },
			{ type: "createNote", path: "b" },
		]);
	});

	it("tolerates a malformed response: missing/non-array ops and non-string notes", async () => {
		expect(await buildPlan(fakeClient({}), "req", true)).toEqual({ ops: [], notes: "" });
		expect(await buildPlan(fakeClient({ ops: "moveFile", notes: 7 }), "req", true)).toEqual({
			ops: [],
			notes: "",
		});
		expect(await buildPlan(fakeClient(null), "req", true)).toEqual({ ops: [], notes: "" });
	});

	it("tells the model deleteNote is disabled in the system prompt when deletions are off", async () => {
		const client = fakeClient({ ops: [] });
		await buildPlan(client, "my request", false);
		const messages = client.sent[0] as Array<{ role: string; content: string }>;
		expect(messages[0].role).toBe("system");
		expect(messages[0].content).toContain("deleteNote is DISABLED");
		expect(messages[1]).toEqual({ role: "user", content: "my request" });

		const client2 = fakeClient({ ops: [] });
		await buildPlan(client2, "my request", true);
		const messages2 = client2.sent[0] as Array<{ role: string; content: string }>;
		expect(messages2[0].content).not.toContain("DISABLED");
		expect(messages2[0].content).toContain('{"type":"deleteNote","path":"<path>"}');
	});
});
