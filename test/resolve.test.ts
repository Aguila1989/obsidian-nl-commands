import { describe, expect, it } from "vitest";
import { exceedsMaxFiles, resolvePlan } from "../src/resolve";
import { Op } from "../src/planner";
import { asApp, FakeApp } from "./fakes";

const APR_10 = Date.parse("2024-04-10T12:00:00");
const APR_20 = Date.parse("2024-04-20T12:00:00");

function vault(): FakeApp {
	const app = new FakeApp();
	app.seed({
		path: "Notes/meeting-alpha.md",
		inlineTags: ["meeting"],
		ctime: APR_10,
		mtime: APR_10,
	});
	app.seed({
		path: "Notes/Sub/meeting-beta.md",
		frontmatter: { tags: ["Meeting", "urgent"] },
		ctime: APR_20,
		mtime: APR_20,
	});
	app.seed({ path: "Notes/idea.md", inlineTags: ["#idea"], ctime: APR_10, mtime: APR_20 });
	app.seed({ path: "Archive/old.md", ctime: APR_10, mtime: APR_10 });
	app.seed({ path: "root.md", ctime: APR_20, mtime: APR_20 });
	app.seed({ path: "Notes/diagram.png", ctime: APR_10, mtime: APR_10 });
	return app;
}

function paths(app: FakeApp, ops: Op[]): string[] {
	return resolvePlan(asApp(app), ops)
		.actions.map((a) => a.file?.path ?? a.toPath ?? "")
		.sort();
}

describe("selector resolution", () => {
	it("folder selector is recursive and does not match sibling-prefix folders", () => {
		const app = vault();
		app.seed({ path: "Notes2/other.md" }); // shares the "Notes" prefix but is a different folder
		const got = paths(app, [
			{ type: "moveFilesMatching", selector: { folder: "Notes" }, toFolder: "X" },
		]);
		expect(got).toEqual([
			"Notes/Sub/meeting-beta.md",
			"Notes/diagram.png",
			"Notes/idea.md",
			"Notes/meeting-alpha.md",
		]);
	});

	it("tag selector matches inline and frontmatter tags, case-insensitively, with or without '#'", () => {
		const app = vault();
		const got = paths(app, [{ type: "addTag", selector: { tag: "#MEETING" }, tag: "x" }]);
		expect(got).toEqual(["Notes/Sub/meeting-beta.md", "Notes/meeting-alpha.md"]);
	});

	it("tag selector does not match nested tags (#meeting/weekly is not #meeting)", () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", inlineTags: ["meeting/weekly"] });
		const { actions, warnings } = resolvePlan(asApp(app), [
			{ type: "addTag", selector: { tag: "meeting" }, tag: "x" },
		]);
		expect(actions).toHaveLength(0);
		expect(warnings).toEqual(["addTag: selector matched no files."]);
	});

	it("glob matches the full name incl. extension; '?' is one char; case-insensitive", () => {
		const app = vault();
		expect(
			paths(app, [{ type: "moveFilesMatching", selector: { glob: "MEETING-*.md" }, toFolder: "X" }])
		).toEqual(["Notes/Sub/meeting-beta.md", "Notes/meeting-alpha.md"]);
		expect(
			paths(app, [{ type: "moveFilesMatching", selector: { glob: "*.png" }, toFolder: "X" }])
		).toEqual(["Notes/diagram.png"]);
		// '?' matches exactly one character — "idea.md" has 4 chars in the base name.
		expect(
			paths(app, [{ type: "moveFilesMatching", selector: { glob: "idea.m?" }, toFolder: "X" }])
		).toEqual(["Notes/idea.md"]);
		// The dot is escaped, not a regex wildcard: "ideaXmd" must not match "idea.md".
		const app2 = new FakeApp();
		app2.seed({ path: "ideaXmd" });
		expect(
			paths(app2, [{ type: "moveFilesMatching", selector: { glob: "idea.md" }, toFolder: "X" }])
		).toEqual([]);
	});

	it("date selectors are inclusive day boundaries on ctime/mtime", () => {
		const app = vault();
		// createdAfter 2024-04-10 includes files created ON the 10th.
		expect(
			paths(app, [
				{ type: "moveFilesMatching", selector: { folder: "Notes", createdAfter: "2024-04-10" }, toFolder: "X" },
			])
		).toHaveLength(4);
		// createdAfter 2024-04-11 excludes the 10th.
		expect(
			paths(app, [
				{ type: "moveFilesMatching", selector: { folder: "Notes", createdAfter: "2024-04-11" }, toFolder: "X" },
			])
		).toEqual(["Notes/Sub/meeting-beta.md"]);
		// createdBefore 2024-04-10 still includes the whole 10th (end of day).
		expect(
			paths(app, [
				{ type: "moveFilesMatching", selector: { folder: "Notes", createdBefore: "2024-04-10" }, toFolder: "X" },
			])
		).toEqual(["Notes/diagram.png", "Notes/idea.md", "Notes/meeting-alpha.md"]);
		// modified window: idea.md was created on the 10th but modified on the 20th.
		expect(
			paths(app, [
				{ type: "moveFilesMatching", selector: { modifiedAfter: "2024-04-15" }, toFolder: "X" },
			])
		).toEqual(["Notes/Sub/meeting-beta.md", "Notes/idea.md", "root.md"]);
	});

	it("all selector fields AND together", () => {
		const app = vault();
		expect(
			paths(app, [
				{
					type: "moveFilesMatching",
					selector: { folder: "Notes", tag: "meeting", glob: "*.md", createdBefore: "2024-04-15" },
					toFolder: "X",
				},
			])
		).toEqual(["Notes/meeting-alpha.md"]);
	});
});

describe("resolvePlan ops", () => {
	it("moveFile warns on missing source and skips a no-op move", () => {
		const app = vault();
		const { actions, warnings } = resolvePlan(asApp(app), [
			{ type: "moveFile", from: "nope.md", to: "x.md" },
			{ type: "moveFile", from: "root.md", to: "root.md" },
			{ type: "moveFile", from: "root.md", to: "Archive/root.md" },
		]);
		expect(warnings).toEqual(['moveFile: "nope.md" not found.']);
		expect(actions).toHaveLength(1);
		expect(actions[0]).toMatchObject({ kind: "move", toPath: "Archive/root.md" });
	});

	it("moveFilesMatching skips files already in the target folder", () => {
		const app = vault();
		const { actions } = resolvePlan(asApp(app), [
			{ type: "moveFilesMatching", selector: { glob: "*.md", tag: "meeting" }, toFolder: "Notes" },
		]);
		// meeting-alpha.md is already at Notes/meeting-alpha.md — only beta moves.
		expect(actions.map((a) => a.toPath)).toEqual(["Notes/meeting-beta.md"]);
	});

	it("renameByPattern supports capture groups, keeps the extension, warns on invalid regex", () => {
		const app = new FakeApp();
		app.seed({ path: "Daily/2024-05-01 note.md" });
		app.seed({ path: "Daily/plain.md" });
		const { actions, warnings } = resolvePlan(asApp(app), [
			{
				type: "renameByPattern",
				selector: { folder: "Daily" },
				match: "^(\\d{4})-(\\d{2})-(\\d{2}) (.*)$",
				replacement: "$4 ($1$2$3)",
			},
			{ type: "renameByPattern", match: "([", replacement: "x" },
		]);
		expect(actions).toHaveLength(1); // plain.md does not match and is skipped silently
		expect(actions[0].toPath).toBe("Daily/note (20240501).md");
		expect(warnings).toEqual(['renameByPattern: invalid regex "([".']);
	});

	it("renameByPattern warns when nothing matched and skips renames to an empty name", () => {
		const app = new FakeApp();
		app.seed({ path: "abc.md" });
		const { actions, warnings } = resolvePlan(asApp(app), [
			{ type: "renameByPattern", match: "^abc$", replacement: "" }, // would produce ".md"
			{ type: "renameByPattern", match: "zzz", replacement: "y" }, // matches nothing
		]);
		expect(actions).toHaveLength(0);
		expect(warnings).toEqual([
			"renameByPattern: nothing matched or all names unchanged.",
			"renameByPattern: nothing matched or all names unchanged.",
		]);
	});

	it("addTag/removeTag/setFrontmatter only target markdown files and normalize the '#'", () => {
		const app = vault();
		const { actions } = resolvePlan(asApp(app), [
			{ type: "addTag", selector: { folder: "Notes" }, tag: "#todo" },
			{ type: "setFrontmatter", selector: { glob: "*.png" }, key: "k", value: "v" },
		]);
		// diagram.png is excluded from addTag; the png-only setFrontmatter yields nothing.
		expect(actions.every((a) => a.kind === "addTag")).toBe(true);
		expect(actions).toHaveLength(3);
		expect(actions[0].tag).toBe("todo");
	});

	it("createNote appends .md, and warns instead of clobbering an existing file", () => {
		const app = vault();
		const { actions, warnings } = resolvePlan(asApp(app), [
			{ type: "createNote", path: "Inbox/new idea" },
			{ type: "createNote", path: "root.md", content: "x" },
		]);
		expect(actions).toEqual([
			expect.objectContaining({ kind: "create", toPath: "Inbox/new idea.md", content: "" }),
		]);
		expect(warnings).toEqual(['createNote: "root.md" already exists, skipping.']);
	});

	it("deleteNote resolves to a trash action and warns on missing files", () => {
		const app = vault();
		const { actions, warnings } = resolvePlan(asApp(app), [
			{ type: "deleteNote", path: "Archive/old.md" },
			{ type: "deleteNote", path: "ghost.md" },
		]);
		expect(actions).toEqual([expect.objectContaining({ kind: "delete" })]);
		expect(warnings).toEqual(['deleteNote: "ghost.md" not found.']);
	});
});

describe("max-files safety cap", () => {
	it("allows touching exactly the cap and refuses one more", () => {
		expect(exceedsMaxFiles(99, 100)).toBe(false);
		expect(exceedsMaxFiles(100, 100)).toBe(false);
		expect(exceedsMaxFiles(101, 100)).toBe(true);
		expect(exceedsMaxFiles(0, 0)).toBe(false);
	});
});
