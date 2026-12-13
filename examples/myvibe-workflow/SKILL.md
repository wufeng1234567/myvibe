---
name: myvibe-workflow
description: >-
  Standard operating procedure for the MyVibe dual-core local workbench: reusable code bricks,
  4-tier knowledge base (prefs, pitfalls, patterns, refs), multi-format file generation,
  document vault companion notes, and outbound red-light security audits via the myvibe MCP server.
---

# MyVibe - Dual-Core Workbench Workflow

This skill pairs with the global `myvibe` MCP server (`call_mcp_tool` with `ServerName: "myvibe"`).

## 1. Dual-Track Naming & Privacy Rules

1. **Disk IDs** for Module 1 must be pure lowercase ASCII: `<category>/<name>` for bricks, `<topic>/<slug>` (`prefs`, `pitfalls`, `patterns`, `refs`) for notes.
2. **Metadata & Docs** (`title`, `aliases`, `summary`, `symptoms`, `BRICK.md`, `NOTE.md`) should use the user's primary language.
3. **Soft Local Warnings, Hard Outbound Gate**:
   - Local saves (`publish_brick`, `save_note`) return redacted `securityWarnings` instead of blocking local workflow.
   - Module 2 document vault ingestion has zero secret scanning so users can organize arbitrary local files freely.
   - Before outward sharing or Git push, run `check_outbound_security` and report red-light alerts explicitly.

---

## 2. Workflow A: Archive or Upgrade a Brick (`publish_brick`)

1. Verify 4 decoupling gates for reusable code: zero `@/api|stores|services` imports, zero hardcoded tenant/business constants, explicit TypeScript/JSDoc contracts, and self-contained helper files.
2. Author a concise `BRICK.md` (<= 40 lines: Scope, Prerequisites, Props/Adapter Contract, Minimal Example, Known Pitfalls).
3. Call `publish_brick` (omit `version` to auto-bump patch) and stamp `BRICK_ORIGIN.json` in the source project.

---

## 3. Workflow B: Record Knowledge Base Notes (`save_note`)

1. Classify into `prefs/<slug>`, `pitfalls/<slug>`, `patterns/<slug>`, or `refs/<slug>`.
2. Set orthogonal taxonomy metadata when calling `save_note`:
   - `domain`: primary layer (`frontend` | `backend` | `fullstack` | `mobile` | `desktop` | `ai` | `engineering` | `personal`)
   - `projects`: leave `[]` for cross-project reusable knowledge; pass specific project short names (e.g., `["myvibe"]`) only when scoped to a dedicated project.
   - Keep `stack` strictly for frameworks/languages and `tags` for concrete scenario keywords without repeating `topic`/`domain`/`stack`.
3. Call `list_notes` first; pass `append: true` when extending an existing note instead of fragmenting duplicates.
4. Follow the category template:
   - `prefs/`: Core Principles / Don't / Do / Scope & Exceptions
   - `pitfalls/`: Symptom / Common LLM Mistake / Root Cause / Verified Fix / Checklist
   - `patterns/`: Scenario / Core Design / Model or State Machine / Constraints
   - `refs/`: Overview & Freshness / Verified Facts & Metrics / Reusable Snippets / Boundaries

---

## 4. Workflow C: Local-First Lookup, Document Vault & Cross-Session Dialogue Search

1. When the user references prior work, training prep, or personal documents, search locally before going to the web: Workspace -> `recall_context` (returns notes/bricks plus automatic Vault & dialogue fallbacks) -> `search_vault` / `search_dialogues` -> Web search.
2. Never dump large external documents into context blindly.
3. Call `search_vault(query, category?)` first to inspect multi-word CJK/English FTS5 snippets and locators across `.pptx`/`.ppt`/`.odp` (`presentation`), `.odt`/`.docx`/`.doc`/`.rtf`, `.pdf`, `.xlsx`/`.ods`/`.csv`/`.tsv`, `.epub`, `.eml`, `.html`, `.md`, and GBK/UTF-16/UTF-8 text files, plus `get_companion_note(id)` for user annotations.
4. Call `read_file_chunk(id, chunkIndex)` one page/slide/sheet/section at a time. Never overwrite heavy binary originals (`.docx` / `.pptx` / `.pdf`).
5. Call `search_dialogues(query)` to recall previous sessions by topic, workspace, or mentioned filename basename; records persist permanently in SQLite FTS5 even after reflection pruning.

---

## 5. Workflow D: Multi-Format File Generation & Folder Ingestion (`generate_file` / `ingest_vault_path`)

1. When the user asks to create formatted documents or sample files (`.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.md`, `.txt`, `.html`, `.xml`, `.json`, `.zip`, `.rar`), call `generate_file(outputPath, title, content, sheets, entries)` directly (or reuse brick `utils/multi-format-file-generator`).
2. When importing local files or folders into the Vault programmatically, call `ingest_vault_path(paths, sourceMode)` to recursively scan directories and map nested files.

---

## 6. Workflow E: Cross-Agent Offload to DeepSeek Harness (`dsh_status` / `delegate_to_dsh` / `get_dsh_task`)

1. Load skill `dsh-offload` whenever offloading tedious, mechanical, read-only, or disjoint-file side-tasks to spare DeepSeek Harness (`dsh` CLI) capacity.
2. Call `delegate_to_dsh(task, cwd, background: true)` (defaults to `magpie` / `workbuddy/deepseek-v4.1-flash`) while Antigravity executes primary architectural work, then retrieve via `get_dsh_task(jobId, waitSeconds)` and verify output (pass `sessionId` for targeted rework).

---

## 7. Workflow F: Quick Notes (`速记/`) Conversion & Full Document Vault CRUD

1. **Layer 1 (Pending Scan)**: Inspect the `[Document Vault (... pending quick note(s) in "速记/")]` hint in MCP server instructions or call `list_quick_notes()` (`includeArchived: false` by default) to inspect unorganized temporary notes without loading full file bodies. Call `list_vault_files(folder?)` or `manage_vault_folder(action: "list")` to inspect managed folder structure.
2. **Layer 2 (Targeted Inspection)**: Call `get_vault_file(id, includeContent: true, maxChars?)` to read a quick note or any light-text/Markdown file body, tags, companion Markdown, and chunk outline (omits heavy HTML previews). Never overwrite heavy binary files—use `read_file_chunk(id, chunkIndex)` instead.
3. **Layer 3 (Refine, Organize, Archive & Full CRUD)**:
   - Convert scratchpad notes into structured Vault documents (`create_vault_file(name, content, folder?, tags?)`) or durable 4-tier knowledge notes (`save_note`), or append/refine them in place (`update_vault_file(id, content?, mode?: "replace"|"append", newName?, targetFolder?, tags?, pinned?)`).
   - Always call `archive_quick_note(id, noteSummary?)` after organizing a scratchpad note so the original moves non-destructively from `"速记/"` into `"速记/已整理/"` with the `"已整理"` tag instead of being silently deleted.
   - Manage folders cleanly via `manage_vault_folder(action: "list"|"create"|"rename"|"delete")`, delete obsolete entries via `delete_vault_file`, import external paths via `ingest_vault_path`, and export single files or whole directory trees safely to local disk via `export_vault_file(id + outputPath | outputDir + folder?, overwrite?)`.
