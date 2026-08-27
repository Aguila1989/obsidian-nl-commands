import { LlmClient } from "./llm";

/**
 * A selector describes a *set* of existing files. All provided fields are ANDed
 * together and resolved deterministically by resolve.ts — never by the LLM.
 */
export interface Selector {
	/** Files whose path is inside this folder (recursive). */
	folder?: string;
	/** Files carrying this tag (with or without leading '#'), inline or frontmatter. */
	tag?: string;
	/** Glob matched against the file name incl. extension, e.g. "meeting-*.md" or "*.png". */
	glob?: string;
	/** Files created on/after this date (YYYY-MM-DD). */
	createdAfter?: string;
	/** Files created on/before this date (YYYY-MM-DD). */
	createdBefore?: string;
	/** Files modified on/after this date (YYYY-MM-DD). */
	modifiedAfter?: string;
	/** Files modified on/before this date (YYYY-MM-DD). */
	modifiedBefore?: string;
	/** An exact vault-relative file path. */
	path?: string;
}

/** The fixed, whitelisted set of operations. Nothing else is ever executed. */
export type Op =
	| { type: "moveFile"; from: string; to: string }
	| { type: "moveFilesMatching"; selector: Selector; toFolder: string }
	| { type: "renameByPattern"; selector?: Selector; match: string; replacement: string }
	| { type: "addTag"; selector: Selector; tag: string }
	| { type: "removeTag"; selector: Selector; tag: string }
	| { type: "setFrontmatter"; selector: Selector; key: string; value: string }
	| { type: "createNote"; path: string; content?: string }
	| { type: "deleteNote"; path: string };

export const OP_TYPES = [
	"moveFile",
	"moveFilesMatching",
	"renameByPattern",
	"addTag",
	"removeTag",
	"setFrontmatter",
	"createNote",
	"deleteNote",
] as const;

interface PlanResponse {
	ops?: Op[];
	notes?: string;
}

/** Description of the whitelist handed to the model so it can only emit valid ops. */
function systemPrompt(allowDelete: boolean): string {
	return [
		"You translate a user's plain-English request into a JSON plan of vault operations.",
		'Respond ONLY as a JSON object: {"ops": Op[], "notes": string}. No prose outside JSON.',
		"",
		"An Op MUST be one of exactly these shapes (no other keys, no other types):",
		'  {"type":"moveFile","from":"<path>","to":"<path>"}',
		'  {"type":"moveFilesMatching","selector":Selector,"toFolder":"<folder>"}',
		'  {"type":"renameByPattern","selector":Selector,"match":"<regex>","replacement":"<str>"}',
		'  {"type":"addTag","selector":Selector,"tag":"<tag>"}',
		'  {"type":"removeTag","selector":Selector,"tag":"<tag>"}',
		'  {"type":"setFrontmatter","selector":Selector,"key":"<key>","value":"<value>"}',
		'  {"type":"createNote","path":"<path>","content":"<markdown>"}',
		allowDelete
			? '  {"type":"deleteNote","path":"<path>"}   // moves to trash only'
			: "  (deleteNote is DISABLED by the user — never emit it)",
		"",
		"A Selector is an object; include only the fields you need, they are ANDed:",
		'  {"folder":"<folder, recursive>","tag":"<tag>","glob":"<name glob incl ext>",',
		'   "createdAfter":"YYYY-MM-DD","createdBefore":"YYYY-MM-DD",',
		'   "modifiedAfter":"YYYY-MM-DD","modifiedBefore":"YYYY-MM-DD","path":"<exact path>"}',
		"",
		"Rules:",
		"- 'match' in renameByPattern is a JavaScript regular expression applied to each file's",
		"  base name (without extension); 'replacement' may use $1, $2 capture groups.",
		"- Paths are vault-relative, use forward slashes, and markdown notes end in .md.",
		"- Prefer selector-based ops (moveFilesMatching, addTag, ...) over listing files you cannot see.",
		"- If the request is impossible with these ops, return an empty ops array and explain in notes.",
	].join("\n");
}

/**
 * Ask the model for a plan. Returns only ops whose type is whitelisted and
 * (for deleteNote) permitted by settings; anything else is discarded.
 */
export async function buildPlan(
	client: LlmClient,
	request: string,
	allowDelete: boolean
): Promise<{ ops: Op[]; notes: string }> {
	const parsed = await client.chatJson<PlanResponse>([
		{ role: "system", content: systemPrompt(allowDelete) },
		{ role: "user", content: request },
	]);

	const rawOps = Array.isArray(parsed?.ops) ? parsed.ops : [];
	const ops: Op[] = [];
	for (const op of rawOps) {
		if (!op || typeof (op as { type?: unknown }).type !== "string") continue;
		if (!(OP_TYPES as readonly string[]).includes(op.type)) continue; // hard whitelist gate
		if (op.type === "deleteNote" && !allowDelete) continue;
		ops.push(op);
	}
	return { ops, notes: typeof parsed?.notes === "string" ? parsed.notes : "" };
}
