import { describe, expect, it } from "vitest";
import { executeActions, undoBatch, UndoBatch } from "../src/execute";
import { ResolvedAction } from "../src/resolve";
import { asApp, FakeApp } from "./fakes";

function removeTagAction(app: FakeApp, path: string, tag: string): ResolvedAction {
	return {
		kind: "removeTag",
		file: app.files.get(path),
		tag,
		description: `Remove tag #${tag} from ${path}`,
	};
}

describe("removeTag inline stripping", () => {
	it("removes a mid-line tag without leaving a double space", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "foo #meeting bar" });
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "meeting")]);
		expect(app.contents.get("a.md")).toBe("foo bar");
	});

	it("removes a tag at start of line and at end of file", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "#meeting notes\nline two #meeting" });
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "meeting")]);
		expect(app.contents.get("a.md")).toBe("notes\nline two");
	});

	it("leaves no trailing space before a newline, including CRLF endings", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "one #meeting\ntwo #meeting\r\nthree" });
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "meeting")]);
		expect(app.contents.get("a.md")).toBe("one\ntwo\r\nthree");
	});

	it("does not touch nested tags (#tag/sub) or longer tags sharing the prefix", async () => {
		const app = new FakeApp();
		app.seed({
			path: "a.md",
			content: "keep #meeting/weekly and #meetings but drop #meeting here",
		});
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "meeting")]);
		expect(app.contents.get("a.md")).toBe("keep #meeting/weekly and #meetings but drop here");
	});

	it("is case-insensitive and does not match mid-word hashes", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "x #MEETING y and word#meeting stays" });
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "meeting")]);
		expect(app.contents.get("a.md")).toBe("x y and word#meeting stays");
	});

	it("escapes regex metacharacters in the tag", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "a #c++ b and #cXX untouched" });
		await executeActions(asApp(app), "r", [removeTagAction(app, "a.md", "c++")]);
		expect(app.contents.get("a.md")).toBe("a b and #cXX untouched");
	});

	it("removes the tag from the frontmatter list, case-insensitively, deleting an emptied list", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", frontmatter: { tags: ["Meeting", "urgent"] } });
		app.seed({ path: "b.md", frontmatter: { tags: ["meeting"] } });
		await executeActions(asApp(app), "r", [
			removeTagAction(app, "a.md", "meeting"),
			removeTagAction(app, "b.md", "meeting"),
		]);
		expect(app.frontmatters.get("a.md")).toEqual({ tags: ["urgent"] });
		expect(app.frontmatters.get("b.md")).toEqual({});
	});
});

describe("addTag", () => {
	it("appends to the frontmatter tags list without duplicating case-insensitively", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", frontmatter: { tags: ["TODO"] } });
		app.seed({ path: "b.md" });
		const mk = (path: string): ResolvedAction => ({
			kind: "addTag",
			file: app.files.get(path),
			tag: "todo",
			description: "",
		});
		const result = await executeActions(asApp(app), "r", [mk("a.md"), mk("b.md")]);
		expect(result.applied).toBe(2);
		expect(app.frontmatters.get("a.md")).toEqual({ tags: ["TODO"] }); // no dup
		expect(app.frontmatters.get("b.md")).toEqual({ tags: ["todo"] });
	});

	it("normalizes a string/scalar tags value into a list and strips '#'", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", frontmatter: { tags: "#one, two" } });
		app.seed({ path: "b.md", frontmatter: { tags: 2024 } });
		const mk = (path: string): ResolvedAction => ({
			kind: "addTag",
			file: app.files.get(path),
			tag: "new",
			description: "",
		});
		await executeActions(asApp(app), "r", [mk("a.md"), mk("b.md")]);
		expect(app.frontmatters.get("a.md")).toEqual({ tags: ["one", "two", "new"] });
		expect(app.frontmatters.get("b.md")).toEqual({ tags: ["2024", "new"] });
	});
});

describe("setFrontmatter value coercion", () => {
	it("coerces booleans and numbers, keeps other strings raw", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md" });
		const file = app.files.get("a.md");
		const mk = (key: string, value: string): ResolvedAction => ({
			kind: "setFrontmatter",
			file,
			key,
			value,
			description: "",
		});
		await executeActions(asApp(app), "r", [
			mk("done", "true"),
			mk("draft", "false"),
			mk("priority", "3"),
			mk("title", "My Note"),
			mk("empty", ""),
		]);
		expect(app.frontmatters.get("a.md")).toEqual({
			done: true,
			draft: false,
			priority: 3,
			title: "My Note",
			empty: "",
		});
	});
});

describe("move / create / delete and the undo log", () => {
	it("moves a file, creating missing parent folders, and records a rename step", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md", content: "body" });
		const result = await executeActions(asApp(app), "move it", [
			{ kind: "move", file: app.files.get("a.md"), toPath: "X/Y/a.md", description: "" },
		]);
		expect(result.applied).toBe(1);
		expect(app.files.has("X/Y/a.md")).toBe(true);
		expect(app.files.has("a.md")).toBe(false);
		expect(app.contents.get("X/Y/a.md")).toBe("body"); // content follows the file
		expect(app.folders.has("X")).toBe(true);
		expect(app.folders.has("X/Y")).toBe(true);
		expect(result.undo.steps).toEqual([{ type: "rename", from: "a.md", to: "X/Y/a.md" }]);
	});

	it("creates a note (with parents) and records a create step; delete goes to system trash", async () => {
		const app = new FakeApp();
		app.seed({ path: "old.md" });
		const result = await executeActions(asApp(app), "r", [
			{ kind: "create", toPath: "Inbox/new.md", content: "hello", description: "" },
			{ kind: "delete", file: app.files.get("old.md"), description: "" },
		]);
		expect(result.applied).toBe(2);
		expect(app.contents.get("Inbox/new.md")).toBe("hello");
		expect(app.trashed).toEqual([{ path: "old.md", system: true }]);
		expect(result.undo.steps).toEqual([{ type: "create", path: "Inbox/new.md" }]);
	});

	it("a failing action is reported and does not stop later actions", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md" });
		app.seed({ path: "taken.md" });
		app.seed({ path: "b.md" });
		const result = await executeActions(asApp(app), "r", [
			{ kind: "move", file: app.files.get("a.md"), toPath: "taken.md", description: "move a" },
			{ kind: "move", file: app.files.get("b.md"), toPath: "ok/b.md", description: "move b" },
		]);
		expect(result.applied).toBe(1);
		expect(result.failed).toBe(1);
		expect(result.errors[0]).toContain("move a");
		expect(result.undo.steps).toEqual([{ type: "rename", from: "b.md", to: "ok/b.md" }]);
	});
});

describe("undoBatch", () => {
	it("reverses creates (trash, non-system) and renames (back), newest first", async () => {
		const app = new FakeApp();
		app.seed({ path: "a.md" });
		const result = await executeActions(asApp(app), "r", [
			{ kind: "move", file: app.files.get("a.md"), toPath: "X/a.md", description: "" },
			{ kind: "create", toPath: "made.md", content: "", description: "" },
		]);
		const { reversed, errors } = await undoBatch(asApp(app), result.undo);
		expect(reversed).toBe(2);
		expect(errors).toEqual([]);
		expect(app.files.has("a.md")).toBe(true);
		expect(app.files.has("X/a.md")).toBe(false);
		expect(app.trashed).toEqual([{ path: "made.md", system: false }]);
	});

	it("reports an error when the renamed file is no longer at its destination", async () => {
		const app = new FakeApp();
		const batch: UndoBatch = {
			request: "r",
			timestamp: 0,
			steps: [{ type: "rename", from: "a.md", to: "gone.md" }],
		};
		const { reversed, errors } = await undoBatch(asApp(app), batch);
		expect(reversed).toBe(0);
		expect(errors).toEqual(["Cannot undo rename, file no longer at gone.md."]);
	});
});
