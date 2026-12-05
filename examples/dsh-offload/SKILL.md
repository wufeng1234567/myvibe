---
name: dsh-offload
description: >-
  Delegate tedious, mechanical, read-only, or parallelizable subtasks to idle DeepSeek Harness
  (`dsh` CLI) workers via the myvibe MCP server. Use whenever Antigravity can offload boilerplate
  unit tests, batch docs/comments, disjoint-file refactors, codebase scans/inventories, or
  independent diff reviews while continuing primary work in parallel.
---

# Cross-Agent Idle LLM Offload (`myvibe` MCP -> `dsh`)

Coordinate Antigravity (main architect & integrator) with idle **DeepSeek Harness (`dsh` headless)** workers backed by spare Magpie / WorkBuddy model quotas.

---

## 1. Decision Matrix: Offload vs. Keep

**Proactively offload to `dsh`** when the subtask is self-contained and has clear boundaries:
- **Parallelizable disjoint edits**: writing boilerplate unit tests, fixtures, i18n/comment passes, JSDoc/README docs, or repetitive mechanical edits on files Antigravity is *not* concurrently editing.
- **Read-only heavy scanning & synthesis**: codebase inventories, dependency/call-site audits, log triage, or second-opinion diff reviews (`permissionMode: "read-only"`).
- **Isolated script / utility generation**: helper scripts or standalone decoupled modules with explicit I/O contracts.

**Keep on Antigravity (do NOT offload)**:
- Core architectural design, cross-cutting state/UX decisions, and ambiguous tasks requiring user clarification.
- Security-critical paths, concurrency/locking fixes, or edits overlapping files currently being edited by Antigravity.
- Tiny 1-2 line edits that take less than 10 seconds directly.
- Final `git push` or outbound sharing (`check_outbound_security` stays on the main agent).

---

## 2. True Parallel Workflow

1. **Before main edits**, identify an independent side-task (e.g., unit tests, doc sweep, second-module audit, or fixture generation).
2. **Dispatch asynchronously** (`background: true`):
   ```json
   {
     "tool": "delegate_to_dsh",
     "arguments": {
       "cwd": "<abs workspace root>",
       "label": "Short human label",
       "permissionMode": "workspace-write",
       "background": true,
       "task": "<concise English self-contained brief>"
     }
   }
   ```
3. **Continue primary work immediately** on Antigravity without waiting.
4. **Collect & review** once primary work is ready:
   ```json
   {
     "tool": "get_dsh_task",
     "arguments": {
       "jobId": "<jobId>",
       "waitSeconds": 45
     }
   }
   ```
5. **Mandatory Main-Agent Review Gate**: Never trust delegated edits blindly. Inspect modified files or test results; if changes are incomplete or miss edge cases, resume the exact same worker via `delegate_to_dsh({ cwd, sessionId, task: "<specific rework instructions>" })`.

---

## 3. Model Routing & Quota Policy

- **Default (omit `provider` / `model`)**: routes to `magpie` / `workbuddy/deepseek-v4.1-flash` (1M context, fast, low cost).
- **Discover or persist defaults**: call `dsh_status` to list live `providers` and `models`; pass `setDefault` only when the user asks to change the persistent default.
- **Flash rotation for batch/parallel fan-outs**: balance load across spare flash tiers (verify exact IDs via `dsh_status`):
  - `workbuddy/deepseek-v4.1-flash`
  - `workbuddy/glm-5.3-flash`
  - `workbuddy/minimax-m3.1-flash`
  - `workbuddy/hy4flash-free`
- **Stronger models (only for genuinely complex isolated coding/review)**: e.g., `workbuddy/deepseek-v4-pro`, `workbuddy/glm-5.3`, `workbuddy/kimi-k3-1`, `workbuddy/minimax-m4`.
- **Cost guardrail**: never default to or batch-dispatch `workbuddy/glm-5.4`.

---

## 4. Permission Modes & Windows Guardrails

- `"read-only"`: Safest mode for analysis, search, audits, and diff review. On Windows, `delegate_to_dsh` automatically disables `tool-pwsh` and `pwsh-sandbox` via `--patch` so `dsh-sandbox-windows-acl` never triggers or modifies NTFS integrity labels.
- `"workspace-write"`: File edits inside `cwd` without shell commands. **Windows note**: `delegate_to_dsh` automatically disables `tool-pwsh` and `pwsh-sandbox` via `--patch` in `read-only` and `workspace-write` modes so `dsh-sandbox-windows-acl` never stamps `Low Mandatory Level` onto user workspaces; `dsh` uses filesystem tools (`read`, `write`, `edit`, `glob`, `grep`) directly.
- `"danger-full-access"`: Use when `dsh` must run `pnpm test`, `tsc`, `node`, or `git diff` inside `cwd` (bypasses the Windows ACL sandbox without modifying directory ACLs). Always constrain allowed file paths in the brief and forbid `git push`, `dsh`, and out-of-scope deletes.

---

## 5. Self-Contained Task Brief Template (Keep English & Concise)

```text
Goal: <1-2 sentences stating exact outcome>
Allowed scope: <exact file paths or directories to read/edit; do not touch other files>
Conventions: <language/style constraints, e.g. concise Chinese source comments, no literal sk-/ghp_ mock secrets>
Verification: <exact read-only check or command if running in danger-full-access>
Output: <concise summary of modified files, findings, and check results>
```
