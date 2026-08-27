// In-memory fake of the small slice of the Obsidian App the plugin uses
// (vault, metadataCache, fileManager). "obsidian" resolves to the shared
// runtime mock via the root vitest config, so TFile/TFolder here are the SAME
// classes the plugin source sees — instanceof checks work.
import { TFile, TFolder } from "obsidian";

export interface SeedSpec {
	path: string;
	content?: string;
	/** Inline (body) tags, with or without '#'. */
	inlineTags?: string[];
	frontmatter?: Record<string, unknown>;
	ctime?: number;
	mtime?: number;
}

function applyPath(file: TFile, path: string): void {
	file.path = path;
	const slash = path.lastIndexOf("/");
	file.name = slash === -1 ? path : path.slice(slash + 1);
	const dot = file.name.lastIndexOf(".");
	file.basename = dot === -1 ? file.name : file.name.slice(0, dot);
	file.extension = dot === -1 ? "" : file.name.slice(dot + 1);
	const parent = new TFolder();
	parent.path = slash === -1 ? "/" : path.slice(0, slash);
	file.parent = parent;
}

export class FakeApp {
	files = new Map<string, TFile>();
	folders = new Map<string, TFolder>();
	contents = new Map<string, string>();
	frontmatters = new Map<string, Record<string, unknown>>();
	inline = new Map<string, string[]>();
	trashed: Array<{ path: string; system: boolean }> = [];

	/** Register a pre-existing file (parents are assumed to exist). */
	seed(spec: SeedSpec): TFile {
		const file = new TFile();
		applyPath(file, spec.path);
		file.stat = { ctime: spec.ctime ?? 0, mtime: spec.mtime ?? 0, size: 0 };
		this.files.set(spec.path, file);
		this.contents.set(spec.path, spec.content ?? "");
		if (spec.frontmatter) this.frontmatters.set(spec.path, { ...spec.frontmatter });
		if (spec.inlineTags) this.inline.set(spec.path, spec.inlineTags);
		// Register ancestor folders so moves within existing trees don't recreate them.
		let acc = "";
		for (const part of spec.path.split("/").slice(0, -1)) {
			acc = acc ? acc + "/" + part : part;
			if (!this.folders.has(acc)) {
				const folder = new TFolder();
				folder.path = acc;
				this.folders.set(acc, folder);
			}
		}
		return file;
	}

	private moveMaps(from: string, to: string): void {
		const set = <T>(m: Map<string, T>) => {
			if (m.has(from)) {
				m.set(to, m.get(from) as T);
				m.delete(from);
			}
		};
		set(this.contents);
		set(this.frontmatters);
		set(this.inline);
	}

	vault = {
		getFiles: (): TFile[] => [...this.files.values()],
		getMarkdownFiles: (): TFile[] => [...this.files.values()].filter((f) => f.extension === "md"),
		getAbstractFileByPath: (p: string): TFile | TFolder | null =>
			this.files.get(p) ?? this.folders.get(p) ?? null,
		create: async (path: string, content: string): Promise<TFile> => {
			if (this.files.has(path)) throw new Error(`File already exists: ${path}`);
			const file = new TFile();
			applyPath(file, path);
			file.stat = { ctime: Date.now(), mtime: Date.now(), size: 0 };
			this.files.set(path, file);
			this.contents.set(path, content);
			return file;
		},
		createFolder: async (path: string): Promise<void> => {
			if (this.folders.has(path)) throw new Error(`Folder already exists: ${path}`);
			const folder = new TFolder();
			folder.path = path;
			this.folders.set(path, folder);
		},
		trash: async (file: TFile, system: boolean): Promise<void> => {
			this.trashed.push({ path: file.path, system });
			this.files.delete(file.path);
		},
		process: async (file: TFile, fn: (data: string) => string): Promise<string> => {
			const next = fn(this.contents.get(file.path) ?? "");
			this.contents.set(file.path, next);
			return next;
		},
	};

	metadataCache = {
		getFileCache: (f: TFile): unknown => {
			const frontmatter = this.frontmatters.get(f.path);
			const tags = (this.inline.get(f.path) ?? []).map((t) => ({
				tag: t.startsWith("#") ? t : "#" + t,
			}));
			if (!frontmatter && tags.length === 0) return null;
			return { tags, frontmatter };
		},
	};

	fileManager = {
		renameFile: async (file: TFile, newPath: string): Promise<void> => {
			if (this.files.has(newPath)) throw new Error(`Destination already exists: ${newPath}`);
			this.files.delete(file.path);
			this.moveMaps(file.path, newPath);
			applyPath(file, newPath);
			this.files.set(newPath, file);
		},
		processFrontMatter: async (
			file: TFile,
			fn: (fm: Record<string, unknown>) => void
		): Promise<void> => {
			const fm = this.frontmatters.get(file.path) ?? {};
			fn(fm);
			this.frontmatters.set(file.path, fm);
		},
	};
}

/** Cast helper: the plugin's functions take the real `App` type. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function asApp(app: FakeApp): any {
	return app;
}
