# AI Bricks MCP (`bricks-mcp`)

Cross-agent MCP server (`stdio`) for cross-project reuse of decoupled source-code **Bricks** and a structured **4-tier Knowledge Base** (`prefs/`, `pitfalls/`, `patterns/`, `refs/`), built around **3-Layer Progressive Disclosure**.

Works uniformly across **Antigravity**, **DeepSeek Harness**, **Claude Code**, **Cursor**, and any MCP-compatible AI coding agent without relying on proprietary client hooks.

---

## Core Architecture

### 1. 3-Layer Progressive Disclosure (via Standard MCP `instructions`)

- **Layer 1 — Inline Catalog (`<= 30` assets)**: On MCP startup, `buildProgressiveIndex()` injects a compact 1-line-per-asset index directly into the server's `instructions`. The host LLM scans it semantically and skips unrelated prompts with zero false-positive hook interruptions. When the repo grows beyond 30 assets, Layer 1 switches automatically to a compact category/topic overview plus on-demand `recall_context`.
- **Layer 2 — Spec / Note Inspection**: Only when relevant, the agent calls `get_brick(id, includeFiles=false)` to inspect `BRICK.md` integration contracts, or `get_note(id)` to load preferences, pitfalls, patterns, or verified reference facts.
- **Layer 3 — Source Copy & Decoupling**: Only after confirming fit does the agent call `get_brick(id, includeFiles=true)` to copy editable source files and write a thin project glue layer.

### 2. Precision Recall Engine (`recall_context`)

- **Strict Field Isolation**: Scores only curated identity fields (`title`, `aliases`, `tags`, optional `triggers`, and co-occurring sentence-level `symptoms`) rather than full Markdown prose or `refs/*` tech-stack inventories.
- **Boundary-Safe Tokenization + IDF**: Uses identifier boundary matching for ASCII tokens, `Intl.Segmenter("zh-CN")` word segmentation for CJK queries, and automatic corpus IDF dampening.
- **Input Sanitizer & Echo Gate**: Strips fenced code blocks, stack traces, file paths, URLs, and self-echoed MCP tool outputs before scoring.

### 3. Security & Decoupling Guards

- **Secret Hard-Block**: Rejects `publish_brick` and `save_note` before touching disk if PEM private keys, API keys (`sk-`, `ghp_`, `github_pat_`, `AIza`, `AKIA`), or hardcoded secret assignments are detected (with redacted error reporting).
- **Coupling Soft Warnings**: Warns on project-internal imports (`@/api/*`, `@/stores/*`, `@/services/*`, `@/pages/*`, `@/views/*`) and hardcoded `localhost`/LAN URLs.
- **Auto Git Versioning**: Automatically commits updates inside your data repository when `.git` is present (`BRICKS_AUTO_COMMIT=false` to disable).

---

## Quick Start

```bash
git clone https://github.com/wufeng1234567/ai-bricks.git
cd ai-bricks
npm install
npm test
```

Configure `BRICKS_ROOT` to point to a dedicated local Git repository (kept separate from this server code so your personal notes and credentials stay private). See `.env.example` and the agent templates under `examples/`:

- Standard MCP JSON config (`Claude Code` / `Cursor` / `Antigravity`): [examples/mcp-config.json](examples/mcp-config.json)
- DeepSeek Harness Cordis patch (`~/.dsh/cordis.patch.yml`): [examples/dsh-cordis.patch.yml](examples/dsh-cordis.patch.yml)
- Global Agent Rule template (`AGENTS.md`): [examples/AGENTS.md](examples/AGENTS.md)
- Archiving & Lookup SOP Skill: [examples/brick-workflow/SKILL.md](examples/brick-workflow/SKILL.md)

---

## Available MCP Tools (10)

| Tool | Purpose |
|---|---|
| `bricks_status` | Check repo path, Git status, counts, server version, and `progressiveMode` |
| `recall_context` | Single-call precision search across bricks & notes with workspace stack tie-breaking |
| `list_bricks` | Lightweight catalog search across `bricks/` (`brick.meta.json` + `BRICK.md`) |
| `get_brick` | Fetch `BRICK.md` contract (`includeFiles: false`) or full source files (`true`) |
| `publish_brick` | Publish or update a decoupled brick (auto patch bump + secret guard + Git commit) |
| `delete_brick` | Delete a brick by ASCII ID or localized title/alias |
| `list_notes` | Search 4-tier knowledge base notes (`prefs`, `pitfalls`, `patterns`, `refs`) |
| `get_note` | Read full `NOTE.md` and metadata by ASCII ID or localized title/alias |
| `save_note` | Create, overwrite, or merge (`append: true`) a note (secret guard + Git commit) |
| `delete_note` | Delete a note by ASCII ID or localized title/alias |

---

## Testing

```bash
# End-to-end MCP stdio smoke tests (19 cases against isolated temp repo)
npm test

# Optional precision recall benchmark (requires populated BRICKS_ROOT repo)
npm run test:bench
```
