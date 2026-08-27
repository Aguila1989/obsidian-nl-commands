import { App, normalizePath, TFile, TFolder } from "obsidian";
import { ResolvedAction } from "./resolve";

/** A reversible step recorded per applied command, newest batch is undone first. */
export type UndoStep =
	| { type: "rename"; from: string; to: string }
	| { type: "create"; path: string };

export interface UndoBatch {
	request: string;
	timestamp: number;
	steps: UndoStep[];
}

export interface ExecuteResult {
	applied: number;
	failed: number;
	errors: string[];
	undo: UndoBatch;
}

/** Ensure the full parent folder chain for a vault path exists, creating ancestors as needed. */
async function ensureParentFolder(app: App, path: string): Promise<void> {
	const idx = path.lastIndexOf("/");
	if (idx < 0) return;
	const folder = path.slice(0, idx);
	if (!folder) return;
	const parts = folder.split("/");
	let acc = "";
	for (const part of parts) {
		acc = acc ? acc + "/" + part : part;
		const existing = app.vault.getAbstractFileByPath(acc);
		if (existing instanceof TFolder) continue;
		if (existing) return; // a file occupies this path; let the caller's op fail loudly
		await app.vault.createFolder(acc).catch(() => {
			/* concurrent create / already exists */
		});
	}
}

/** Parse a frontmatter scalar: booleans and finite numbers, otherwise the raw string. */
function coerceValue(raw: string): string | number | boolean {
	const trimmed = raw.trim();
	if (trimmed === "true") return true;
	if (trimmed === "false") return false;
	if (trimmed !== "" && !Number.isNaN(Number(trimmed))) return Number(trimmed);
	return raw;
}

/**
 * Apply every resolved action in order. Uses fileManager.renameFile for
 * moves/renames so links are preserved, processFrontMatter for metadata,
 * and vault.trash for deletes. Records an undo batch for renames and creates.
 */
export async function executeActions(
	app: App,
	request: string,
	actions: ResolvedAction[]
): Promise<ExecuteResult> {
	const steps: UndoStep[] = [];
	const errors: string[] = [];
	let applied = 0;

	for (const a of actions) {
		try {
			switch (a.kind) {
				case "move":
				case "rename": {
					if (!a.file || !a.toPath) break;
					const from = a.file.path;
					await ensureParentFolder(app, a.toPath);
					await app.fileManager.renameFile(a.file, a.toPath);
					steps.push({ type: "rename", from, to: a.toPath });
					applied++;
					break;
				}
				case "addTag": {
					if (!a.file || !a.tag) break;
					const wantAdd = a.tag.toLowerCase();
					await app.fileManager.processFrontMatter(a.file, (fm) => {
						const list = normalizeTagList(fm.tags);
						// Tags are case-insensitive in Obsidian; match how resolve.ts selects files.
						if (!list.some((t) => t.toLowerCase() === wantAdd)) list.push(a.tag as string);
						fm.tags = list;
					});
					applied++;
					break;
				}
				case "removeTag": {
					if (!a.file || !a.tag) break;
					// Tags are case-insensitive in Obsidian; match how resolve.ts selects files.
					const wantRemove = a.tag.toLowerCase();
					await app.fileManager.processFrontMatter(a.file, (fm) => {
						const list = normalizeTagList(fm.tags).filter((t) => t.toLowerCase() !== wantRemove);
						if (list.length > 0) fm.tags = list;
						else delete fm.tags;
					});
					// resolve.ts selects on inline tags too (getAllTags), so strip inline
					// occurrences as well. The lookahead avoids touching nested tags like
					// #tag/sub or longer tags sharing the prefix.
					const escapedTag = a.tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
					// Also swallow horizontal whitespace after the tag so removing a
					// mid-line tag ("foo #bar baz") does not leave a double space.
					const inlineRe = new RegExp("(^|\\s)#" + escapedTag + "(?![\\w/-])[ \\t]*", "gi");
					await app.vault.process(a.file, (data) =>
						data.replace(inlineRe, (match, lead: string, offset: number) => {
							// When the tag sat at the end of a line (or of the file), also drop a
							// leading horizontal space so no trailing whitespace is left behind.
							const after = data[offset + match.length];
							const atLineEnd = after === undefined || after === "\n" || after === "\r";
							return atLineEnd && (lead === " " || lead === "\t") ? "" : lead;
						})
					);
					applied++;
					break;
				}
				case "setFrontmatter": {
					if (!a.file || a.key === undefined) break;
					await app.fileManager.processFrontMatter(a.file, (fm) => {
						fm[a.key as string] = coerceValue(a.value ?? "");
					});
					applied++;
					break;
				}
				case "create": {
					if (!a.toPath) break;
					await ensureParentFolder(app, a.toPath);
					await app.vault.create(a.toPath, a.content ?? "");
					steps.push({ type: "create", path: a.toPath });
					applied++;
					break;
				}
				case "delete": {
					if (!a.file) break;
					await app.vault.trash(a.file, true); // move to trash — never a permanent delete
					applied++;
					break;
				}
			}
		} catch (e) {
			errors.push(`${a.description}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}

	return {
		applied,
		failed: errors.length,
		errors,
		undo: { request, timestamp: Date.now(), steps },
	};
}

/** Coerce a frontmatter tags value (string | string[] | undefined) into a string[]. */
function normalizeTagList(value: unknown): string[] {
	if (Array.isArray(value)) return value.map((v) => String(v).replace(/^#/, ""));
	// YAML scalars like `tags: 2024` parse as number/boolean — keep them, don't clobber.
	if (typeof value === "number" || typeof value === "boolean") return [String(value)];
	if (typeof value === "string" && value.trim() !== "") {
		return value
			.split(/[\s,]+/)
			.map((v) => v.replace(/^#/, ""))
			.filter((v) => v.length > 0);
	}
	return [];
}

/** Reverse one applied batch: undo creates (trash) then renames (rename back), newest first. */
export async function undoBatch(app: App, batch: UndoBatch): Promise<{ reversed: number; errors: string[] }> {
	const errors: string[] = [];
	let reversed = 0;
	// Reverse order so later steps are undone before earlier ones.
	for (const step of [...batch.steps].reverse()) {
		try {
			if (step.type === "rename") {
				const current = app.vault.getAbstractFileByPath(normalizePath(step.to));
				if (current instanceof TFile) {
					await ensureParentFolder(app, step.from);
					await app.fileManager.renameFile(current, step.from);
					reversed++;
				} else {
					errors.push(`Cannot undo rename, file no longer at ${step.to}.`);
				}
			} else if (step.type === "create") {
				const created = app.vault.getAbstractFileByPath(normalizePath(step.path));
				if (created instanceof TFile) {
					await app.vault.trash(created, false);
					reversed++;
				}
			}
		} catch (e) {
			errors.push(e instanceof Error ? e.message : String(e));
		}
	}
	return { reversed, errors };
}
