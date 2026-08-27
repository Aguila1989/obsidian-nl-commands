import { App, Modal, Setting } from "obsidian";
import { ResolvedAction } from "./resolve";

const KIND_LABELS: Record<ResolvedAction["kind"], string> = {
	move: "Move",
	rename: "Rename",
	addTag: "Add tag",
	removeTag: "Remove tag",
	setFrontmatter: "Set frontmatter",
	create: "Create note",
	delete: "Delete (trash)",
};

/**
 * Shows every concrete resolved action grouped by kind with counts. Nothing is
 * executed until the user presses Apply.
 */
export class PreviewModal extends Modal {
	constructor(
		app: App,
		private request: string,
		private actions: ResolvedAction[],
		private warnings: string[],
		private notes: string,
		private onApply: () => void
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nlc-preview");
		contentEl.createEl("h3", { text: "Preview changes" });
		contentEl.createEl("p", { cls: "nlc-request", text: `Request: ${this.request}` });

		if (this.notes) {
			contentEl.createEl("p", { cls: "nlc-notes", text: this.notes });
		}

		if (this.warnings.length > 0) {
			const w = contentEl.createDiv({ cls: "nlc-warnings" });
			w.createEl("strong", { text: "Warnings" });
			const ul = w.createEl("ul");
			for (const msg of this.warnings) ul.createEl("li", { text: msg });
		}

		if (this.actions.length === 0) {
			contentEl.createEl("p", {
				cls: "nlc-empty",
				text: "No concrete actions were resolved. Nothing to apply.",
			});
			new Setting(contentEl).addButton((b) =>
				b
					.setButtonText("Close")
					.setCta()
					.onClick(() => this.close())
			);
			return;
		}

		// Group by kind for a scannable summary.
		const groups = new Map<ResolvedAction["kind"], ResolvedAction[]>();
		for (const a of this.actions) {
			const arr = groups.get(a.kind) ?? [];
			arr.push(a);
			groups.set(a.kind, arr);
		}

		const summary = contentEl.createDiv({ cls: "nlc-summary" });
		summary.createEl("strong", { text: `${this.actions.length} action(s):` });
		const chips = summary.createDiv({ cls: "nlc-chips" });
		for (const [kind, arr] of groups) {
			chips.createSpan({ cls: "nlc-chip", text: `${KIND_LABELS[kind]} ${arr.length}` });
		}

		const list = contentEl.createDiv({ cls: "nlc-list" });
		for (const [kind, arr] of groups) {
			const section = list.createDiv({ cls: "nlc-section" });
			section.createEl("div", {
				cls: "nlc-section-title",
				text: `${KIND_LABELS[kind]} — ${arr.length}`,
			});
			const ul = section.createEl("ul");
			for (const a of arr) ul.createEl("li", { text: a.description });
		}

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText(`Apply ${this.actions.length} action(s)`)
					.setCta()
					.onClick(() => {
						this.close();
						this.onApply();
					})
			);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
