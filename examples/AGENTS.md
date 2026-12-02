<!-- BEGIN ai-bricks-rule -->
## AI Bricks - Cross-Project Reuse & Knowledge Base (3-Layer Progressive Disclosure)

- **Layer 1 (Catalog Scan)**:
  - Check the inline `[Local Catalog]` in the `bricks` MCP server instructions first; use your own semantic judgment to skip immediately on unrelated tasks.
  - If the catalog is summarized (> 30 assets) or you need deeper matching, call `recall_context` (or `list_bricks` / `list_notes`).
- **Layer 2 (On-Demand Spec / Note Inspection)**:
  - Only when semantically relevant, fetch details instead of guessing:
    - `[Preference]` (`prefs/*`): call `get_note` and follow the user's UI/UX, product, writing, and coding preferences strictly.
    - `[Pitfall]` (`pitfalls/*`): call `get_note` to avoid documented LLM mistakes and apply the verified fix.
    - `[Pattern]` (`patterns/*`): call `get_note` to reuse proven business/architecture blueprints and state models.
    - `[Reference]` (`refs/*`): call `get_note` and ground outputs in verified personal facts and project metrics without fabricating or altering numbers.
    - `[Brick]`: call `get_brick` (`includeFiles: false`) first to inspect `BRICK.md` before pulling source files.
- **Layer 3 (Source Reuse & Two-Layer Separation)**:
  - Call `get_brick` (`includeFiles: true`) only after confirming fit.
  - Separate the pure reusable layer (props/callbacks/adapters only; zero project-specific API clients, global stores, or hardcoded business constants) from the project glue layer.
- **User Action Triggers (Any Language)**:
  - Archive/save reusable module -> load `brick-workflow`, pass decoupling checks, author `BRICK.md`, call `publish_brick` with pure lowercase ASCII `id` + localized metadata, and write `BRICK_ORIGIN.json`.
  - Sync/upgrade improvements back to bricks library -> load `brick-workflow`, locate brick via `BRICK_ORIGIN.json` or `recall_context`, strip project-specific edits, and call `publish_brick`.
  - Record/save preference, pitfall, pattern, or factual reference -> load `brick-workflow`, route to `prefs/<slug>`, `pitfalls/<slug>`, `patterns/<slug>`, or `refs/<slug>`, check `list_notes` first for new vs `append: true`, and call `save_note`.
- **Post-Verification Prompt (Never Auto-Save Without Confirmation)**:
  - After verifying a decoupled reusable module, briefly ask whether to archive it into the bricks library.
  - After discovering a persistent user preference, non-obvious pitfall, reusable design pattern, or verified career/reference fact sheet, briefly ask whether to save it into `prefs/`, `pitfalls/`, `patterns/`, or `refs/`.
<!-- END ai-bricks-rule -->
