# Natural-Language Commands

Turn plain-English requests into **previewable, multi-step vault operations**. You describe what you
want ("move all notes tagged #meeting into Archive/Meetings"); the plugin asks an LLM for a plan drawn
from a fixed, whitelisted set of operations, resolves that plan to concrete files **itself**, shows you
exactly what will happen, and does nothing until you press **Apply**.

## Features

- **Whitelisted operations only** — the model can propose exactly eight op types; anything else is
  discarded before resolution:

  | Op | What it does |
  | --- | --- |
  | `moveFile{from,to}` | Move one file to a new path. |
  | `moveFilesMatching{selector,toFolder}` | Move every file a selector matches into a folder. |
  | `renameByPattern{selector?,match,replacement}` | Regex-rename base names (`$1` groups supported). |
  | `addTag{selector,tag}` | Add a frontmatter tag to matching notes. |
  | `removeTag{selector,tag}` | Remove a frontmatter tag from matching notes. |
  | `setFrontmatter{selector,key,value}` | Set a frontmatter key (booleans/numbers auto-detected). |
  | `createNote{path,content}` | Create a new note. |
  | `deleteNote{path}` | Move a note to trash. **Disabled unless you enable deletions.** |

- **Local, deterministic selectors** — a selector matches a *set* of existing files; all provided
  fields are ANDed and evaluated by the plugin, never by the LLM:

  ```
  { folder, tag, glob, createdAfter, createdBefore, modifiedAfter, modifiedBefore, path }
  ```

  - `folder` — recursive, vault-relative.
  - `tag` — with or without `#`, matches inline **and** frontmatter tags.
  - `glob` — matched against the file name including extension, e.g. `meeting-*.md`, `*.png`.
  - date fields — `YYYY-MM-DD`, compared against the file's created/modified time.
  - `path` — an exact vault-relative path.

- **Preview before anything happens** — every run shows the full list of concrete actions grouped by
  kind with counts; execution happens exclusively on **Apply**.
- **Safe execution** — moves/renames use `fileManager.renameFile` so internal links are preserved,
  tags/frontmatter use `processFrontMatter`, and deletes only ever go to the trash and only when
  explicitly enabled. A per-command file cap is enforced before the preview.
- **Undo** — the most recent applied command can be reversed (moves, renames, and created notes).

## How to use

1. **Prompt** — Run the command *Run a natural-language command* (or the wand ribbon icon) and type
   your request.
2. **Plan** — Your request plus a description of the allowed operation types is sent to the chat model,
   which returns a JSON array of operations. Any op that is not on the whitelist (or `deleteNote` when
   deletions are disabled) is discarded before anything else happens.
3. **Resolve** — The plugin evaluates each operation's *selector* against your vault locally
   (folder, tag, name-glob, date, or exact path) to produce a flat list of concrete actions. The LLM
   never sees or picks your files — it only proposes rules.
4. **Preview** — A modal lists every concrete action grouped by kind with counts
   (e.g. "Move — 12"). Nothing has changed yet.
5. **Apply** — Only on your click.

Commands:

- **Run a natural-language command** — prompt → plan → preview → apply.
- **Undo last natural-language command** — reverses the most recent applied command. Moves and renames
  are renamed back (links preserved); notes created by the command are moved to trash. Tag and
  frontmatter edits are content changes and are **not** part of the undo log.

## Settings

- **Allow deletions** — off by default. When off, any `deleteNote` the model proposes is dropped.
- **Max files affected** — safety cap; if a resolved plan would touch more items than this, it is
  refused before the preview is shown.
- **LLM connection** — API base URL, API key (stored locally), and chat model.
  OpenAI-compatible; works with OpenAI, Ollama, or LM Studio.

## Limitations

- `addTag` writes only to the frontmatter `tags` list. `removeTag` clears the tag from the frontmatter
  list **and** strips matching inline `#tags` from the note body (so notes selected purely by an inline
  tag are not silent no-ops) — that body edit is a content change and is **not** in the undo log.
- Undo covers moves, renames, and created notes only (not tag/frontmatter edits or deletions).
- Selector matching is deterministic and literal — the model's job is only to choose good selectors.
- Requires a configured, reachable LLM endpoint; poor plans surface as warnings or an empty preview.

## Installation

This plugin is **not yet in the community store**. To install it manually:

1. Build from the repo root (`npm install && npm run build`) so `main.js` is produced next to `manifest.json`.
2. Copy `manifest.json`, `main.js`, and `styles.css` into `<vault>/.obsidian/plugins/nl-commands/`.
3. Enable **Natural-Language Commands** in *Settings → Community plugins*.
4. Open the plugin settings, fill in your LLM base URL / key / model.
5. Run *Run a natural-language command*, type a request, review the preview, and apply.

## Support

If this plugin is useful to you, you can support its development at
[Buy Me a Coffee](https://buymeacoffee.com/aguila1989).
