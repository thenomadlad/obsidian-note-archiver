import {
	App,
	Editor,
	MarkdownView,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TAbstractFile,
	TFile,
	TFolder,
	normalizePath,
} from "obsidian";

const ARCHIVE_FOLDER_GROUPINGS = ["NoGrouping", "Year", "Month"] as const;
type ArchiveFolderGrouping = (typeof ARCHIVE_FOLDER_GROUPINGS)[number];

interface NoteArchiverSettings {
	version: string;
	archiveFolderName: string;
	grouping: ArchiveFolderGrouping;
}

const DEFAULT_SETTINGS: NoteArchiverSettings = {
	version: "0.1.0",
	archiveFolderName: "Archive",
	grouping: "NoGrouping",
};

export default class NoteArchiverPlugin extends Plugin {
	settings: NoteArchiverSettings;

	async onload() {
		await this.loadSettings();

		// This adds an editor command that can perform some operation on the current editor instance
		this.addCommand({
			id: "archive-current-note",
			name: "Archive current note",
			editorCheckCallback: (
				checking: boolean,
				editor: Editor,
				view: MarkdownView
			) => {
				if (checking) {
					return !view.file?.path.startsWith(
						this.settings.archiveFolderName
					);
				} else {
					if (view.file)
						this.archivePage(view.file.path);
					return true;
				}
			}
		});

		// on right-clicking a file
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!file.path.startsWith(this.settings.archiveFolderName)) {
					menu.addItem((item) => {
						item.setTitle("Archive file")
							.setIcon("archive")
							.onClick(async () => {
								this.archivePage(file.path);
							});
					});
				}
			})
		);

		// on clicking the 3-dots on the top right of an editor
		this.registerEvent(
			this.app.workspace.on("editor-menu", (menu, editor, view) => {
				menu.addItem((item) => {
					const path = view.file?.path;

					if (
						path &&
						!path.startsWith(this.settings.archiveFolderName)
					) {
						item.setTitle("Archive file")
							.setIcon("archive")
							.onClick(async () => {
								this.archivePage(path ?? "");
							});
					}
				});
			})
		);

		// This adds a settings tab so the user can configure various aspects of the plugin
		this.addSettingTab(new NoteArchiverSettingTab(this.app, this));
	}

	onunload() {}

	async archivePage(path: string) {
		const targetFile = this.app.vault.getAbstractFileByPath(
			path
		) as TAbstractFile;
		// get and create archive folder
		let archiveFolder = this.settings.archiveFolderName;
		if (this.settings.grouping === "NoGrouping") {
			archiveFolder = this.settings.archiveFolderName;
		} else {
			if (this.settings.grouping === "Year") {
				const year = new Date().getFullYear();

				archiveFolder = normalizePath(
					`${this.settings.archiveFolderName}/${year}`
				);
			} else if (this.settings.grouping === "Month") {
				const now = new Date();
				const year = now.getFullYear();
				const paddedMonthNumber = (now.getMonth() + 1)
					.toString()
					.padStart(2, "0");
				const monthName = now.toLocaleString("default", {
					month: "long",
				});

				archiveFolder = normalizePath(
						`${this.settings.archiveFolderName}/${year}/${paddedMonthNumber}-${monthName}`
				);
			}
		}

		// new path for archived file
		const newPath = normalizePath(`${archiveFolder}/${path}`);

		// make sure the folder for the file exists
		const newFolder = newPath.substring(0, newPath.lastIndexOf('/'));
		if (this.app.vault.getAbstractFileByPath(newFolder) === null) {
			try {
				await this.app.vault.createFolder(newFolder);
			} catch (error) {
				const regex = /Folder already exists/i;
				if (!regex.test(error))
					throw error;
			}
		}

		// move the file/folder, resolving any collision at the destination
		const finalPath = await this.archiveInto(targetFile, newPath);

		new Notice(`${path} moved to ${finalPath}`);
	}

	// Move an item to destPath, resolving collisions: a folder merges into an
	// existing folder (recursing on its children), a file gets an incrementing
	// " N" suffix. Returns the path actually used.
	async archiveInto(
		item: TAbstractFile,
		destPath: string
	): Promise<string> {
		const existing = this.app.vault.getAbstractFileByPath(destPath);

		if (item instanceof TFolder) {
			if (existing === null) {
				await this.app.fileManager.renameFile(item, destPath);
				return destPath;
			}
			if (existing instanceof TFolder) {
				// merge: move each child into the existing folder
				for (const child of [...item.children]) {
					await this.archiveInto(
						child,
						normalizePath(`${destPath}/${child.name}`)
					);
				}
				if (item.children.length === 0)
					await this.app.fileManager.trashFile(item);
				return destPath;
			}
			// a file already occupies the folder path: pick a free name
			destPath = this.getUniquePath(destPath, false);
			await this.app.fileManager.renameFile(item, destPath);
			return destPath;
		}

		if (existing !== null) destPath = this.getUniquePath(destPath, true);
		await this.app.fileManager.renameFile(item, destPath);
		return destPath;
	}

	// Append " 1", " 2", ... before the extension until the path is free.
	getUniquePath(destPath: string, hasExtension: boolean): string {
		const dir = destPath.substring(0, destPath.lastIndexOf("/"));
		let name = destPath.substring(destPath.lastIndexOf("/") + 1);
		let ext = "";
		if (hasExtension) {
			const dot = name.lastIndexOf(".");
			if (dot > 0) {
				ext = name.substring(dot);
				name = name.substring(0, dot);
			}
		}

		let i = 1;
		let candidate: string;
		do {
			candidate = normalizePath(`${dir}/${name} ${i}${ext}`);
			i++;
		} while (this.app.vault.getAbstractFileByPath(candidate) !== null);
		return candidate;
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData()
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

class NoteArchiverSettingTab extends PluginSettingTab {
	plugin: NoteArchiverPlugin;

	constructor(app: App, plugin: NoteArchiverPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;

		containerEl.empty();

		// folder path
		const folderPathSetting = new Setting(containerEl)
			.setName("Archive folder")
			.setDesc("Where should I put your archived files?")
			.addText((text) =>
				text
					.setPlaceholder("Enter your secret")
					.setValue(this.plugin.settings.archiveFolderName)
					.onChange(async (value) => {
						const folder = normalizePath(value);
						this.plugin.settings.archiveFolderName = folder;
						await this.plugin.saveSettings();

						updateFolderPathHelpMessage(
							this.plugin.settings.archiveFolderName
						);
					})
			);

		// helper message for folder path not existing
		const folderPathHelpMessage = folderPathSetting.infoEl.createEl("p", {
			text: "",
			cls: ["setting-item-description", "setting-item-extra-info"],
		});
		const updateFolderPathHelpMessage = (folder: string) => {
			const abstractFile = this.app.vault.getAbstractFileByPath(
				normalizePath(folder)
			);
			if (!abstractFile) {
				folderPathHelpMessage.textContent =
					"Folder not in vault, it will be created when you archive a note here";
			} else {
				if (abstractFile instanceof TFile) {
					folderPathHelpMessage.textContent =
						"File exists with this name, you can't archive anything until you change this";
				} else {
					folderPathHelpMessage.textContent =
						"Folder exists, all good";
				}
			}
		};
		updateFolderPathHelpMessage(this.plugin.settings.archiveFolderName);

		new Setting(containerEl)
			.setName("Group by")
			.setDesc("Should I group your archived files?")
			.addDropdown((dropdown) =>
				dropdown
					.addOption("NoGrouping", "Don't group my files")
					.addOption("Year", "Group by year file is archived")
					.addOption(
						"Month",
						"Group by year and month file is archived"
					)
					.setValue(this.plugin.settings.grouping)
					.onChange(async (value) => {
						if (
							!ARCHIVE_FOLDER_GROUPINGS.find(
								(validName) => value === validName
							)
						) {
							throw new Error(
								"Unable to parse ArchiveFolderGrouping from value " +
									value
							);
						}

						this.plugin.settings.grouping =
							value as ArchiveFolderGrouping;
						await this.plugin.saveSettings();
					})
			);
	}
}
