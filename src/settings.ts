import { App, PluginSettingTab, Setting } from "obsidian";
import { DEFAULT_LLM_SETTINGS, LlmSettings } from "./llm";
import type NlCommandsPlugin from "./main";

export interface NlCommandsSettings extends LlmSettings {
	/** Whether deleteNote ops (trash) are allowed. Off by default for safety. */
	allowDelete: boolean;
	/** Hard cap on the number of files a single command may touch. */
	maxFilesAffected: number;
}

export const DEFAULT_SETTINGS: NlCommandsSettings = {
	...DEFAULT_LLM_SETTINGS,
	allowDelete: false,
	maxFilesAffected: 100,
};

export class NlCommandsSettingTab extends PluginSettingTab {
	plugin: NlCommandsPlugin;

	constructor(app: App, plugin: NlCommandsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName("Allow deletions")
			.setDesc(
				"Let plans include deleteNote operations. Deletes always go to the system trash, never a hard delete. Off by default."
			)
			.addToggle((t) =>
				t.setValue(this.plugin.settings.allowDelete).onChange(async (v) => {
					this.plugin.settings.allowDelete = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Max files affected")
			.setDesc(
				"Safety cap. If a resolved plan would touch more files than this, it is refused before preview."
			)
			.addText((t) =>
				t
					.setPlaceholder("100")
					.setValue(String(this.plugin.settings.maxFilesAffected))
					.onChange(async (v) => {
						const n = Number.parseInt(v, 10);
						this.plugin.settings.maxFilesAffected = Number.isFinite(n) && n > 0 ? n : 100;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName("LLM connection").setHeading();

		new Setting(containerEl)
			.setName("API base URL")
			.setDesc("OpenAI-compatible endpoint. Works with OpenAI, Ollama, LM Studio, etc.")
			.addText((t) =>
				t
					.setPlaceholder("https://api.openai.com/v1")
					.setValue(this.plugin.settings.baseUrl)
					.onChange(async (v) => {
						this.plugin.settings.baseUrl = v.trim();
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName("API key")
			.setDesc("Stored locally in your vault. Leave blank for a keyless local server.")
			.addText((t) => {
				t.inputEl.type = "password";
				t.setPlaceholder("sk-...")
					.setValue(this.plugin.settings.apiKey)
					.onChange(async (v) => {
						this.plugin.settings.apiKey = v.trim();
						await this.plugin.saveSettings();
					});
			});

		new Setting(containerEl)
			.setName("Chat model")
			.setDesc("Model used to turn your request into a plan.")
			.addText((t) =>
				t
					.setPlaceholder("gpt-4o-mini")
					.setValue(this.plugin.settings.chatModel)
					.onChange(async (v) => {
						this.plugin.settings.chatModel = v.trim();
						await this.plugin.saveSettings();
					})
			);
	}
}
