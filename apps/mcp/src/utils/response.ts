/**
 * MCP 工具统一响应序列化与三层渐进式 Prompt 指令组装。
 * 注意：此目录及 tools/* 下所有运行时返回给宿主模型的字符串必须严格保持纯英文，仅源码注释使用中文。
 */
import {
  buildCompactPersonaPromptBlock,
  buildProgressiveIndex,
  getPersonaConfig
} from "@myvibe/core";

export function okJson(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2)
      }
    ]
  };
}

export function errText(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: `Error: ${message}`
      }
    ]
  };
}

export function buildServerInstructions(root: string): string {
  const personaCfg = getPersonaConfig(root);
  const personaEnabled = personaCfg.enabled && personaCfg.mode !== "off";
  const staticLines = [
    "MyVibe dual-core local workbench: (1) cross-project source-code bricks, 4-tier knowledge base (`prefs`/`pitfalls`/`patterns`/`refs`) & cross-session dialogue history, and (2) multi-format document vault & file generator.",
    "Layer 1 (Catalog Scan & Local-First Lookup): Inspect `[Local Catalog]` below first; if summarized (> 30 assets) or when recalling past discussions/personal files, call `recall_context(intent, cwd)` (auto-checks Vault & past dialogues), `search_dialogues(query)`, `search_vault(query)`, `list_vault_files(folder?)`, or `list_quick_notes()` for scratch notes in `'速记/'` BEFORE falling back to public web search.",
    "Layer 2 (On-Demand Spec / Note / File Content): When relevant, call `get_brick(id)` (defaults `includeFiles: false`, returning `BRICK.md` + `filePaths`), `get_note(id)` for knowledge notes, `get_vault_file(id, includeContent?)` for targeted Vault text & chunk outline, `read_file_chunk(id, chunkIndex)` for heavy docs (`.pptx`/`.ppt`/`.odp`/`.docx`/`.doc`/`.odt`/`.xlsx`/`.xls`/`.ods`/`.pdf`/`.epub`/`.eml`/`.html`), or `get_companion_note(id)` for annotations. Use `get_developer_persona(intent, cwd)` in compact mode (omits full `PROFILE.md` unless `includeProfile: true`) and `manage_persona_rules` (`list`/`delete`) alongside `save_persona_rule`.",
    "Layer 3 (CRUD, Maintenance, Generation, Scratchpad Conversion & Export): Call `get_brick(id, includeFiles: true)` only after confirming fit. Operate on Document Vault files and folders cleanly via `create_vault_file`, `update_vault_file` (replace/append/rename/move/tags/pin), `delete_vault_file`, `manage_vault_folder`, `vault_maintain` (`copy_file`/`refresh_health`), `ingest_vault_path`, `export_vault_file`, and `generate_file`. For temporary notes in `'速记/'`, convert via `create_vault_file` or `save_note` and call `archive_quick_note(id, noteSummary)` to move originals safely into `'速记/已整理'`. Use `list_ai_models` with `query`/`offset`/`limit` pagination.",
    "Cross-Agent Idle LLM Offload (`dsh`): Use `dsh_status`, `delegate_to_dsh`, and `get_dsh_task` to offload self-contained, mechanical, or parallelizable side-tasks (boilerplate unit tests, batch docs/comments, repetitive disjoint-file edits, read-only scans/audits, second-opinion diff reviews) to idle DeepSeek Harness workers (default `magpie` / `workbuddy/deepseek-v4.1-flash`, pass `background: true` to work in parallel). Keep core architecture, ambiguous decisions, and final diff review on the main agent; use `sessionId` to request rework if needed.",
    "Naming & Storage: Brick/Note disk IDs MUST be pure lowercase ASCII `<category>/<name>` or `<topic>/<slug>` matching [a-z0-9-], while human-facing metadata and Markdown bodies use the user's primary language. When updating an existing note, check `list_notes` and pass `append: true`. Before outward sharing or Git push, call `check_outbound_security`.",
    "Quiz, Interview & Practice: `quiz` supports `quiz_import_bank`, `quiz_append_questions`, `quiz_update_question`, `quiz_start_round`, `quiz_submit_answer`, `quiz_submit_short_answer`, `quiz_self_assess_short`, `quiz_get_bank` (paginated via `offset`/`limit`/`includeQuestions`), `quiz_list_banks`, `quiz_get_progress`, `quiz_reset_progress`, `quiz_delete_bank`, and `quiz_manage_bank` (`update_meta`/`delete_question`/`toggle_favorite`/`clear_wrong_book`/`export_bank`/`get_settings`/`save_settings`). Mock interviews use `interview_list_questions`, `interview_get_detail`, `interview_submit_turn`, `interview_evaluate_session`, and `interview_manage`. Hand-coding drills use `practice_list_problems`, `practice_get_problem` (defaults `includeSolution: false`), and `practice_manage_and_run` (`judge`/`scratchpad`/`create_problem`/`delete_problem`/`export_pitfall`)."
  ];
  if (personaEnabled) {
    staticLines.push(
      "Silent Habit Capture: Completed Q+A turns are synced automatically in hook-enabled hosts. On non-hook hosts, call `sync_dialogue_turn` or `log_habit_observation` (<500 chars, never raw code or habits already in PROFILE.md) only on explicit user corrections or recurring engineering rules."
    );
  }
  const staticRules = staticLines.join("\n");

  const personaBlock = buildCompactPersonaPromptBlock(root);
  const catalogBlock = buildProgressiveIndex(root);
  return personaBlock ? `${staticRules}\n\n${personaBlock}\n\n${catalogBlock}` : `${staticRules}\n\n${catalogBlock}`;
}
