import { Notice, Plugin } from "obsidian";
import { LlmClient } from "./llm";
import { buildPlan } from "./planner";
import { exceedsMaxFiles, resolvePlan } from "./resolve";
import { executeActions, undoBatch, UndoBatch } from "./execute";
import { PromptModal } from "./promptModal";
import { PreviewModal } from "./previewModal";
import { DEFAULT_SETTINGS, NlCommandsSettings, NlCommandsSettingTab } from "./settings";

interface PluginData {
	settings: NlCommandsSettings;
	undoLog: UndoBatch[];
}

const MAX_UNDO_BATCHES = 20;

export default class NlCommandsPlugin extends Plugin {
	settings: NlCommandsSettings = { ...DEFAULT_SETTINGS };
	private undoLog: UndoBatch[] = [];

	async onload(): Promise<void> {
		await this.loadPluginData();

		this.addSettingTab(new NlCommandsSettingTab(this.app, this));

		this.addRibbonIcon("wand", "Run a natural-language command", () => this.runCommand());

		this.addCommand({
			id: "run-nl-command",
			name: "Run a natural-language command",
			callback: () => this.runCommand(),
		});

		this.addCommand({
			id: "undo-last-nl-command",
			name: "Undo last natural-language command",
			callback: () => {
				this.undoLast().catch((e) => {
					new Notice(`NL Commands: undo failed — ${e instanceof Error ? e.message : String(e)}`);
				});
			},
		});
	}

	/** Prompt → plan → resolve → preview. Execution happens on Apply only. */
	private runCommand(): void {
		const client = new LlmClient(this.settings);
		if (!client.configured()) {
			new Notice("NL Commands: set your LLM API base URL and key in settings first.");
			return;
		}

		new PromptModal(this.app, (request) => {
			void this.planAndPreview(client, request);
		}).open();
	}

	private async planAndPreview(client: LlmClient, request: string): Promise<void> {
		const notice = new Notice("NL Commands: planning…", 0);
		try {
			const { ops, notes } = await buildPlan(client, request, this.settings.allowDelete);
			const { actions, warnings } = resolvePlan(this.app, ops);

			if (exceedsMaxFiles(actions.length, this.settings.maxFilesAffected)) {
				new Notice(
					`NL Commands: plan would touch ${actions.length} items, over the cap of ${this.settings.maxFilesAffected}. Aborting.`
				);
				return;
			}

			new PreviewModal(this.app, request, actions, warnings, notes, () => {
				this.apply(request, actions).catch((e) => {
					new Notice(`NL Commands: apply failed — ${e instanceof Error ? e.message : String(e)}`);
				});
			}).open();
		} catch (e) {
			new Notice(`NL Commands: planning failed — ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			notice.hide();
		}
	}

	private async apply(request: string, actions: Parameters<typeof executeActions>[2]): Promise<void> {
		const result = await executeActions(this.app, request, actions);
		if (result.undo.steps.length > 0) {
			this.undoLog.push(result.undo);
			if (this.undoLog.length > MAX_UNDO_BATCHES) this.undoLog.shift();
			await this.savePluginData();
		}
		let msg = `NL Commands: applied ${result.applied} action(s).`;
		if (result.failed > 0) msg += ` ${result.failed} failed.`;
		new Notice(msg);
		for (const err of result.errors.slice(0, 3)) new Notice(err);
	}

	private async undoLast(): Promise<void> {
		const batch = this.undoLog.pop();
		if (!batch) {
			new Notice("NL Commands: nothing to undo.");
			return;
		}
		const { reversed, errors } = await undoBatch(this.app, batch);
		await this.savePluginData();
		let msg = `NL Commands: undid ${reversed} change(s) from "${batch.request}".`;
		if (errors.length > 0) msg += ` ${errors.length} could not be reversed.`;
		new Notice(msg);
		for (const err of errors.slice(0, 3)) new Notice(err);
	}

	private async loadPluginData(): Promise<void> {
		const data = (await this.loadData()) as Partial<PluginData> | null;
		this.settings = { ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) };
		this.undoLog = Array.isArray(data?.undoLog) ? (data?.undoLog as UndoBatch[]) : [];
	}

	private async savePluginData(): Promise<void> {
		const data: PluginData = { settings: this.settings, undoLog: this.undoLog };
		await this.saveData(data);
	}

	/** Called by the settings tab after any change. */
	async saveSettings(): Promise<void> {
		await this.savePluginData();
	}
}
