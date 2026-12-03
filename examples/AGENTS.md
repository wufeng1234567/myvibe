<!-- BEGIN myvibe-rule -->
## MyVibe - Dual-Core Workbench & Knowledge Base (3-Layer Progressive Disclosure)

- **Layer 1 (Catalog Scan)**:
  - Check the inline `[Local Catalog]` and `[Document Vault]` summary in the `myvibe` MCP server instructions first; skip immediately on unrelated tasks.
  - If the bricks/notes catalog is summarized (> 30 assets) or deeper matching is needed, call `recall_context` (or `list_bricks` / `list_notes`).
  - For local documents (`.docx`, `.pdf`, `.html`, `.md`, etc.), call `search_vault` ONLY when the user asks about their personal files or documents.
- **Layer 2 (On-Demand Spec / Note / Companion Inspection)**:
  - Only when semantically relevant, fetch details instead of guessing:
    - `[Preference]` (`prefs/*`): call `get_note` and follow the user's UI/UX, product, writing, versioning, and coding rules strictly.
    - `[Pitfall]` (`pitfalls/*`): call `get_note` to avoid documented mistakes and apply verified fixes.
    - `[Pattern]` (`patterns/*`): call `get_note` to reuse proven architecture blueprints and state models.
    - `[Reference]` (`refs/*`): call `get_note` and ground outputs in verified personal facts without altering numbers.
    - `[Brick]`: call `get_brick` (`includeFiles: false`) first to inspect `BRICK.md`.
    - `[Vault File]`: call `get_companion_note` or `read_file_chunk(id, chunkIndex)` for read-only page/section slices of heavy documents.
- **Layer 3 (Source Reuse & Two-Layer Separation)**:
  - Call `get_brick` (`includeFiles: true`) only after confirming fit; keep reusable code strictly decoupled from project stores/APIs.
  - When asked to create formatted files or test samples (`.pdf`, `.docx`, `.doc`, `.xlsx`, `.xls`, `.csv`, `.md`, `.txt`, `.html`, `.xml`, `.zip`, `.rar`), call `generate_file` (or check `refs/file-test-fixtures` for the 75-sample edge-case suite).
- **Standing UI, Testing & Code Guardrails**:
  - **Tiered UI QA**: Run automated `browser` subagent walkthroughs ONLY on major UI refactors/new layouts or explicit user request; for small/routine UI changes, verify via `build` + `typecheck` + unit/API tests and hand off for fast hands-on user review.
  - **Minimalist Low-Cognitive-Load UI**: Never print internal rationale or defensive motives (e.g., "to avoid rogue software hijacking...") in UI copy; avoid redundant manual path inputs when `Ctrl+V` clipboard paste and File/Folder pickers exist; in narrow sidebars (`260px-360px`), use compact single-row popover filters (`vue/facet-filter-bar`), single-line truncated titles, and collapsible folder group headers instead of multi-row chip walls.
  - **Secret-Scanner Safe Tests**: Never commit literal fake API-key substrings (`sk-ant-...`, `ghp_...`, `AKIA...`) in test or fixture generator code; construct mock tokens dynamically at runtime (e.g., `["sk", "ant", "..."].join("-")`) so pre-commit secret guards do not block commits.
- **Local Soft Warnings vs Outbound Red-Light Gate**:
  - Local saves to bricks/notes emit soft security warnings (`securityWarnings`) instead of hard-blocking local development.
  - Before creating a share bundle or pushing to an external Git repository, call `check_outbound_security` and surface any red-light alerts to the user.
- **User Action Triggers (Any Language)**:
  - Archive/upgrade a brick or record a note (`prefs/`, `pitfalls/`, `patterns/`, `refs/`) -> load `myvibe-workflow`, follow decoupling/template rules, and write to `myvibe`.
  - Proactively record newly stated user habits/aesthetic rules and reusable decoupled UI/utility bricks into `myvibe`, or ask briefly when unsure.
<!-- END myvibe-rule -->
