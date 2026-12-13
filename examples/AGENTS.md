<!-- BEGIN myvibe-rule -->
## MyVibe - Dual-Core Workbench & Knowledge Base (3-Layer Progressive Disclosure)

- **Layer 1 (Catalog Scan)**:
  - Check the inline `[Local Catalog]` and `[Document Vault]` summary in the `myvibe` MCP server instructions first; skip immediately on unrelated tasks.
  - When the user references prior work, training/notes, or personal files, follow **Local-First Lookup**: Workspace -> `recall_context` / `search_vault` / `search_dialogues` -> Web search.
  - If the bricks/notes catalog is summarized (> 30 assets) or deeper matching is needed, call `recall_context` (auto-includes top Vault & dialogue fallback hits by default; or call `list_bricks` / `list_notes`).
  - For local documents (`.pptx`, `.ppt`, `.odp`, `.odt`, `.docx`, `.doc`, `.pdf`, `.xlsx`, `.ods`, `.csv`, `.tsv`, `.epub`, `.eml`, `.html`, `.md`, GBK/UTF-16/UTF-8 text), call `search_vault` or `list_vault_files(folder?)` ONLY when relevant to the user's question or files.
  - For temporary scratchpad notes captured under `"速记/"`, check the `[Document Vault (... pending quick note(s) in "速记/")]` hint first and call `list_quick_notes()` when inspecting or organizing scratch notes.
  - Call `search_dialogues` when recalling past sessions, decisions, or file names discussed previously across sessions (persists permanently even after persona-stream pruning).
- **Layer 2 (On-Demand Spec / Note / File Content Inspection)**:
  - Only when semantically relevant, fetch details instead of guessing:
    - `[Preference]` (`prefs/*`): call `get_note` and follow the user's UI/UX, product, writing, versioning, and coding rules strictly.
    - `[Pitfall]` (`pitfalls/*`): call `get_note` to avoid documented mistakes and apply verified fixes.
    - `[Pattern]` (`patterns/*`): call `get_note` to reuse proven architecture blueprints and state models.
    - `[Reference]` (`refs/*`): call `get_note` and ground outputs in verified personal facts without altering numbers.
    - `[Brick]`: call `get_brick` (`includeFiles: false`) first to inspect `BRICK.md`.
    - `[Vault File]`: call `get_vault_file(id, includeContent?, maxChars?)` for light-text/Markdown bodies and chunk outlines, `get_companion_note` for annotations, or `read_file_chunk(id, chunkIndex)` for read-only page/section slices of heavy documents.
- **Layer 3 (CRUD, Generation, Scratchpad Conversion & Export)**:
  - Call `get_brick` (`includeFiles: true`) only after confirming fit; keep reusable code strictly decoupled from project stores/APIs.
  - To organize or operate on Vault files/folders, use `create_vault_file` (new managed text/Markdown doc), `update_vault_file` (replace/append text, rename, move folder, tags, pin), `delete_vault_file`, `manage_vault_folder` (`list`/`create`/`rename`/`delete`), `ingest_vault_path` (import), and `export_vault_file` (export single file or folder tree to disk with overwrite protection).
  - When organizing scratchpad notes in `"速记/"`, read them via `list_quick_notes` -> `get_vault_file`, synthesize structured outputs via `create_vault_file` / `save_note`, and call `archive_quick_note(id, noteSummary)` so originals stay safely archived in `"速记/已整理"`.
  - When asked to create formatted files or test samples (`.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.md`, `.txt`, `.html`, `.xml`, `.zip`, `.rar`), call `generate_file` (or check `refs/file-test-fixtures` for the 75-sample edge-case suite).
- **Standing UI, Testing & Code Guardrails**:
  - **Tiered UI QA**: Run automated `browser` subagent walkthroughs ONLY on major UI refactors/new layouts or explicit user request; for small/routine UI changes, verify via `build` + `typecheck` + unit/API tests and hand off for fast hands-on user review.
  - **Minimalist Low-Cognitive-Load UI**: Never print internal rationale or defensive motives (e.g., "to avoid rogue software hijacking...") in UI copy; avoid redundant manual path inputs or explicit shortcut hint buttons when silent `Ctrl+V` paste and File/Folder pickers exist; in narrow sidebars (`260px-360px`), use unified single-row popover filters (`vue/facet-filter-bar`) and single-line truncated titles; whenever expanding many items downward (collapsible disclosure / accordion / folder groups, `prefs/collapsible-disclosure-ux`), use borderless blended sections (`vue/collapsible-folder-section`) with `position: sticky; top: 0` collapse/expand headers, constrained inner `max-height`, and hover-only transparent thin scrollbars.
  - **Secret-Scanner Safe Tests**: Never commit literal fake API-key substrings (`sk-ant-...`, `ghp_...`, `AKIA...`) in test or fixture generator code; construct mock tokens dynamically at runtime (e.g., `["sk", "ant", "..."].join("-")`) so pre-commit secret guards do not block commits.
  - **Atomic Git Commits & Incremental Pushes (`prefs/git-commit-push-hygiene`)**: Never accumulate a large pile of multi-feature changes into one giant commit/push. Follow **1 commit = 1 cohesive logical unit** (separate `feat` / `fix` / `refactor` / `style` / `docs` / `test`), commit and push incrementally right after each independent unit passes `build`/`typecheck`/`test`, stage explicit file paths (`git add <files>`, never `git add -A`), and write structured Chinese Conventional Commits (`type(scope): 中文摘要` + bullet body covering 动机/根因、修改点、验证结果) so `git log` / `bisect` / `revert` stay clean and traceable.
- **Local Soft Warnings vs Outbound Red-Light Gate**:
  - Local saves to bricks/notes emit soft security warnings (`securityWarnings`) instead of hard-blocking local development.
  - Before creating a share bundle or pushing to an external Git repository, call `check_outbound_security` and surface any red-light alerts to the user.
- **User Action Triggers (Any Language)**:
  - Archive/upgrade a brick or record a note (`prefs/`, `pitfalls/`, `patterns/`, `refs/`) -> load `myvibe-workflow`, follow decoupling/template rules, and write to `myvibe`.
  - Proactively record newly stated user habits/aesthetic rules and reusable decoupled UI/utility bricks into `myvibe`, or ask briefly when unsure.
  - **Idle LLM Offload (`dsh`)**: When handling tedious, mechanical, read-only, or disjoint-file side-tasks (boilerplate tests, batch docs/comments, scans/audits, second-opinion reviews) that benefit from parallel execution, load `dsh-offload` and dispatch via `myvibe` / `delegate_to_dsh` (default `magpie` / `workbuddy/deepseek-v4.1-flash`, pass `background: true` while working on primary tasks; keep core architecture & final review on the main agent).
<!-- END myvibe-rule -->
