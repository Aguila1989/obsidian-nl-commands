import { App, getAllTags, normalizePath, TFile } from "obsidian";
import { Op, Selector } from "./planner";

/** A single concrete change against one target, ready to execute and to preview. */
export interface ResolvedAction {
	kind: "move" | "rename" | "addTag" | "removeTag" | "setFrontmatter" | "create" | "delete";
	/** Existing file the action operates on (absent for 'create'). */
	file?: TFile;
	/** New vault path (move/rename target, or path to create). */
	toPath?: string;
	tag?: string;
	key?: string;
	value?: string;
	content?: string;
	/** One-line human-readable summary shown in the preview. */
	description: string;
}

export interface ResolveResult {
	actions: ResolvedAction[];
	/** Non-fatal problems (unresolved selectors, missing files, no-op renames). */
	warnings: string[];
}

/** Turn a name-glob (incl. extension) into an anchored, case-insensitive RegExp. */
function globToRegExp(glob: string): RegExp {
	const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
	const pattern = escaped.replace(/\*/g, ".*").replace(/\?/g, ".");
	return new RegExp("^" + pattern + "$", "i");
}

function cleanTag(tag: string): string {
	return tag.replace(/^#/, "").trim();
}

function dayStart(date: string): number {
	return Date.parse(date + "T00:00:00");
}
function dayEnd(date: string): number {
	return Date.parse(date + "T23:59:59.999");
}

/** Resolve a Selector to concrete files, evaluating every provided field as an AND. */
function selectFiles(app: App, sel: Selector): TFile[] {
	let files = app.vault.getFiles();

	if (sel.path) {
		const norm = normalizePath(sel.path);
		files = files.filter((f) => f.path === norm);
	}
	if (sel.folder) {
		const folder = normalizePath(sel.folder).replace(/\/+$/, "");
		const prefix = folder === "" || folder === "/" ? "" : folder + "/";
		files = files.filter((f) => f.path.startsWith(prefix));
	}
	if (sel.glob) {
		const re = globToRegExp(sel.glob);
		files = files.filter((f) => re.test(f.name));
	}
	if (sel.tag) {
		const want = cleanTag(sel.tag).toLowerCase();
		files = files.filter((f) => {
			const cache = app.metadataCache.getFileCache(f);
			if (!cache) return false;
			const tags = getAllTags(cache) ?? [];
			return tags.some((t) => cleanTag(t).toLowerCase() === want);
		});
	}
	if (sel.createdAfter) {
		const t = dayStart(sel.createdAfter);
		if (!Number.isNaN(t)) files = files.filter((f) => f.stat.ctime >= t);
	}
	if (sel.createdBefore) {
		const t = dayEnd(sel.createdBefore);
		if (!Number.isNaN(t)) files = files.filter((f) => f.stat.ctime <= t);
	}
	if (sel.modifiedAfter) {
		const t = dayStart(sel.modifiedAfter);
		if (!Number.isNaN(t)) files = files.filter((f) => f.stat.mtime >= t);
	}
	if (sel.modifiedBefore) {
		const t = dayEnd(sel.modifiedBefore);
		if (!Number.isNaN(t)) files = files.filter((f) => f.stat.mtime <= t);
	}
	return files;
}

/** Join a folder and a file name into a normalized vault path. */
function joinPath(folder: string, name: string): string {
	const f = normalizePath(folder).replace(/\/+$/, "");
	return normalizePath(f === "" || f === "/" ? name : f + "/" + name);
}

/**
 * Safety-cap check: true when a resolved plan would touch more items than the
 * user's "max files affected" setting allows (touching exactly the cap is fine).
 */
export function exceedsMaxFiles(actionCount: number, maxFilesAffected: number): boolean {
	return actionCount > maxFilesAffected;
}

/**
 * Expand a plan (array of ops) into a flat list of concrete resolved actions.
 * Pure with respect to the vault — it only reads, never mutates.
 */
export function resolvePlan(app: App, ops: Op[]): ResolveResult {
	const actions: ResolvedAction[] = [];
	const warnings: string[] = [];

	const asFile = (path: string): TFile | null => {
		const f = app.vault.getAbstractFileByPath(normalizePath(path));
		return f instanceof TFile ? f : null;
	};

	for (const op of ops) {
		try {
		switch (op.type) {
			case "moveFile": {
				const file = asFile(op.from);
				if (!file) {
					warnings.push(`moveFile: "${op.from}" not found.`);
					break;
				}
				const to = normalizePath(op.to);
				if (to === file.path) break;
				actions.push({
					kind: "move",
					file,
					toPath: to,
					description: `Move ${file.path} → ${to}`,
				});
				break;
			}
			case "moveFilesMatching": {
				const files = selectFiles(app, op.selector);
				if (files.length === 0) {
					warnings.push("moveFilesMatching: selector matched no files.");
					break;
				}
				for (const file of files) {
					const to = joinPath(op.toFolder, file.name);
					if (to === file.path) continue;
					actions.push({
						kind: "move",
						file,
						toPath: to,
						description: `Move ${file.path} → ${to}`,
					});
				}
				break;
			}
			case "renameByPattern": {
				const files = op.selector ? selectFiles(app, op.selector) : app.vault.getMarkdownFiles();
				let re: RegExp;
				try {
					re = new RegExp(op.match);
				} catch {
					warnings.push(`renameByPattern: invalid regex "${op.match}".`);
					break;
				}
				let matched = 0;
				for (const file of files) {
					if (!re.test(file.basename)) continue;
					const newBase = file.basename.replace(re, op.replacement);
					if (newBase === file.basename || newBase.trim() === "") continue;
					const ext = file.extension ? "." + file.extension : "";
					const folder = file.parent ? file.parent.path : "";
					const to = joinPath(folder === "/" ? "" : folder, newBase + ext);
					if (to === file.path) continue;
					matched++;
					actions.push({
						kind: "rename",
						file,
						toPath: to,
						description: `Rename ${file.path} → ${to}`,
					});
				}
				if (matched === 0) warnings.push("renameByPattern: nothing matched or all names unchanged.");
				break;
			}
			case "addTag": {
				const files = selectFiles(app, op.selector);
				const tag = cleanTag(op.tag);
				if (files.length === 0) warnings.push("addTag: selector matched no files.");
				for (const file of files) {
					if (file.extension !== "md") continue;
					actions.push({
						kind: "addTag",
						file,
						tag,
						description: `Add tag #${tag} to ${file.path}`,
					});
				}
				break;
			}
			case "removeTag": {
				const files = selectFiles(app, op.selector);
				const tag = cleanTag(op.tag);
				if (files.length === 0) warnings.push("removeTag: selector matched no files.");
				for (const file of files) {
					if (file.extension !== "md") continue;
					actions.push({
						kind: "removeTag",
						file,
						tag,
						description: `Remove tag #${tag} from ${file.path}`,
					});
				}
				break;
			}
			case "setFrontmatter": {
				const files = selectFiles(app, op.selector);
				if (files.length === 0) warnings.push("setFrontmatter: selector matched no files.");
				for (const file of files) {
					if (file.extension !== "md") continue;
					actions.push({
						kind: "setFrontmatter",
						file,
						key: op.key,
						value: op.value,
						description: `Set ${op.key} = ${op.value} in ${file.path}`,
					});
				}
				break;
			}
			case "createNote": {
				const path = normalizePath(op.path.endsWith(".md") ? op.path : op.path + ".md");
				if (app.vault.getAbstractFileByPath(path)) {
					warnings.push(`createNote: "${path}" already exists, skipping.`);
					break;
				}
				actions.push({
					kind: "create",
					toPath: path,
					content: op.content ?? "",
					description: `Create note ${path}`,
				});
				break;
			}
			case "deleteNote": {
				const file = asFile(op.path);
				if (!file) {
					warnings.push(`deleteNote: "${op.path}" not found.`);
					break;
				}
				actions.push({
					kind: "delete",
					file,
					description: `Trash ${file.path}`,
				});
				break;
			}
		}
		} catch (e) {
			warnings.push(
				`${op.type}: could not resolve — ${e instanceof Error ? e.message : String(e)}`
			);
		}
	}

	return { actions, warnings };
}
