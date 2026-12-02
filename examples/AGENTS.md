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
- **Local Soft Warnings vs Outbound Red-Light Gate**:
  - Local saves to bricks/notes emit soft security warnings (`securityWarnings`) instead of hard-blocking local development.
  - Before creating a share bundle or pushing to an external Git repository, call `check_outbound_security` and surface any red-light alerts to the user.
- **User Action Triggers (Any Language)**:
  - Archive/upgrade a brick or record a note (`prefs/`, `pitfalls/`, `patterns/`, `refs/`) -> load `myvibe-workflow`, follow decoupling/template rules, and write to `myvibe`.
  - After discovering a persistent user preference, pitfall, reusable pattern, or verified fact sheet, briefly ask whether to save it into `myvibe`.
<!-- END myvibe-rule -->
