import { App, Modal, Setting } from "obsidian";

/** A simple free-text prompt asking the user for a natural-language request. */
export class PromptModal extends Modal {
	private value = "";

	constructor(
		app: App,
		private onSubmit: (request: string) => void
	) {
		super(app);
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.addClass("nlc-prompt");
		contentEl.createEl("h3", { text: "Run a natural-language command" });
		contentEl.createEl("p", {
			cls: "nlc-hint",
			text: 'e.g. "Move all notes tagged #meeting into Archive/Meetings" or "Rename daily-* notes by removing the daily- prefix".',
		});

		const ta = contentEl.createEl("textarea", { cls: "nlc-textarea" });
		ta.rows = 4;
		ta.placeholder = "Describe what you want to do to your vault…";
		ta.addEventListener("input", () => (this.value = ta.value));
		// Cmd/Ctrl+Enter submits.
		ta.addEventListener("keydown", (ev) => {
			if ((ev.metaKey || ev.ctrlKey) && ev.key === "Enter") {
				ev.preventDefault();
				this.submit();
			}
		});
		window.setTimeout(() => ta.focus(), 0);

		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b
					.setButtonText("Plan")
					.setCta()
					.onClick(() => this.submit())
			);
	}

	private submit(): void {
		const request = this.value.trim();
		if (!request) return;
		this.close();
		this.onSubmit(request);
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
