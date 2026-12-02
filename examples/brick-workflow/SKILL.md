---
name: brick-workflow
description: >-
  Standard operating procedure for the cross-project bricks and 4-tier knowledge base
  (prefs, pitfalls, patterns, refs via the bricks MCP server). Activate when archiving
  or reusing code bricks, reverse-syncing improvements, or recording/retrieving user
  preferences (prefs/), technical pitfalls (pitfalls/), reusable patterns (patterns/),
  and verified personal/reference materials (refs/).
---

# AI Bricks - Cross-Project Reuse & Knowledge Base Workflow

This skill pairs with the global `bricks` MCP server.
Core principles:
1. Disk IDs are always pure lowercase ASCII (`<category>/<name>` or `<topic>/<slug>`).
2. Human-facing metadata (`title`, `aliases`, `categoryLabel`, `topicLabel`, `summary`, `symptoms`) and Markdown docs (`BRICK.md`, `NOTE.md`) MUST be written in the user's primary language (e.g., Chinese when the user communicates in Chinese) so future lookups match effortlessly.
3. Source-copy workflow: bricks are copied as editable source files, never black-box packages.
4. Strict decoupling and desensitivity gates apply before publishing any brick or note.

---

## 1. Dual-Track Naming Convention

### A. Code Bricks (`publish_brick`)
- Pure lowercase ASCII `id` (`<category>/<name>`): `react-ui/<name>`, `vue-ui/<name>`, `uniapp/<name>`, `hooks/<name>`, `node-backend/<name>`, `python-tools/<name>`, `utils/<name>`.

### B. Knowledge Base Notes (`save_note`) - 4 Canonical Categories
Route every note into one of these 4 pure-ASCII top-level `topic` directories (put tech stacks or domains like `uniapp`, `vue3`, `resume`, `mysql` inside `stack` and `tags` so search boosting works automatically):
1. **`prefs/<slug>`** (`[Preference]`): User interaction habits, UI/UX taste, layout preferences, product design red lines, resume/writing habits, and personal coding style rules.
2. **`pitfalls/<slug>`** (`[Pitfall]`): Platform, framework, database, export/formatting, or recurring LLM mistakes and their verified fixes.
3. **`patterns/<slug>`** (`[Pattern]`): Reusable business architecture, unified table designs, state machines, and structured document/resume templates.
4. **`refs/<slug>`** (`[Reference]`): Verified personal factual materials (project achievements, real metrics, education, awards, tech stack inventory) and static reference sheets reused across resumes, portfolios, or defense decks.

---

## 2. Workflow A: Archive a Brick (`publish_brick`)

### Decoupling Gates (Fix in-place before publishing if any check fails)
1. **Zero Project-Internal Imports**: No imports from `@/api/`, `@/stores/`, `@/services/`, or project-specific singletons. Convert external data and side effects into props, callbacks, or an injected adapter interface.
2. **Zero Hardcoded Business Constants**: No project API domains, token storage keys, tenant IDs, or business-specific copy.
3. **Explicit Type Contracts**: Export clear TypeScript interfaces / JSDoc contracts for all required inputs and callbacks.
4. **Self-Contained File Set**: Include all child components, types, and standalone helper utilities required for the brick to compile.

### Author `BRICK.md` (<= 40 lines, in the user's language)
1. Scope & Boundaries
2. External Dependencies & Prerequisites
3. Adapter / Props Contract
4. Minimal Integration Example (<= 10 lines)
5. Known Pitfalls

### Publish & Stamp Origin
1. Call `publish_brick`.
2. Write `BRICK_ORIGIN.json` next to the module in the source project (`id`, `title`, `version`, `syncedAt`).
3. Report title, ASCII `id`, version, file count, and decoupling status.

---

## 3. Workflow B: Reuse a Brick (`recall_context` / `list_bricks` -> `get_brick`)

1. **Lightweight Search**: Use `recall_context` (with `cwd`) or `list_bricks`.
2. **Evaluate Before Copying**: Call `get_brick` with `includeFiles: false` first. Compare `BRICK.md` against the target project's `package.json` and styling setup. Summarize match quality, missing dependencies, and needed adaptations before copying.
3. **Copy Source & Build Glue Layer**: Call `get_brick` with `includeFiles: true`, write files into the target project, preserve `BRICK_ORIGIN.json`, install missing dependencies, and write the project-specific glue container.
4. **Verify**: Run typecheck or build before handing back.

---

## 4. Workflow C: Upgrade / Reverse-Sync a Brick

1. **Locate Original Brick**: Read `BRICK_ORIGIN.json` or search via `recall_context`.
2. **Diff & Strip Project-Specific Code**: Keep generic fixes/enhancements only, strip business slots/copy/APIs, and re-verify all 4 Decoupling Gates.
3. **Publish New Version**: Update `BRICK.md`, call `publish_brick` (omit `version` to auto-bump patch), and update `BRICK_ORIGIN.json`.

---

## 5. Workflow D: Record Knowledge Base Notes (`save_note`)

1. **Choose the Canonical Category & Deduplicate First**:
   - Classify into `prefs/<slug>`, `pitfalls/<slug>`, `patterns/<slug>`, or `refs/<slug>`.
   - Call `list_notes` with `topic` and keywords first. If a closely related note exists, pass `append: true` to append `## N. <Entry Title>` and merge `symptoms`/`tags`/`aliases` instead of fragmenting notes.
2. **Desensitize**: Remove private API keys, credentials, secrets, and sensitive private IDs/phone numbers; for `refs/`, keep only factual items the user intends to reuse across resumes/applications.
3. **Use the Category-Specific `NOTE.md` Template (in the user's language)**:
   - **For `prefs/<slug>`**:
     - Core Principles
     - Anti-Patterns to Reject (Don't)
     - Preferred Approach (Do)
     - Scope & Exceptions
   - **For `pitfalls/<slug>`**:
     - Symptom (exact error or visual defect)
     - Common LLM Mistake
     - Root Cause
     - Verified Fix
     - Prevention Checklist (1-2 checkboxes)
   - **For `patterns/<slug>`**:
     - Business / Document Scenario
     - Core Design / Section Blueprint
     - Data Model / State Machine / Outline
     - Edge Cases & Constraints
   - **For `refs/<slug>`**:
     - Overview & Freshness (purpose and last verified date)
     - Verified Facts & Metrics (exact project details, numbers, dates, stack)
     - Reusable Copy Snippets / Usage Notes
     - Boundaries (never fabricate or alter verified figures)
4. **Save & Report**: Call `save_note` with `id`, `title`, `aliases`, `summary`, `stack`, `tags`, `symptoms` (for pitfalls/patterns), `relatedBricks`, and `content`. Report title, ASCII `id`, category, and whether created or appended.

---

## 6. Workflow E: Pre-Work & Debugging Lookup (`[Local Catalog]` / `recall_context` -> `get_note`)

1. Check the Layer-1 `[Local Catalog]` in the `bricks` MCP server instructions (or call `recall_context` / `list_notes` when the catalog is summarized) before drafting resumes/presentations, designing UX flows, coding platform-sensitive features, or debugging errors, and read relevant notes via `get_note`.
2. Respect `[Preference]` rules strictly, avoid `[Pitfall]` mistakes using the verified fix, reuse `[Pattern]` designs where applicable, and ground factual claims in `[Reference]` notes without inventing unverified metrics.
