---
title: "Novel Writer"
description: "Configure writing providers, plan and review stories with project context, then apply guarded source drafts."
order: 8
---

## Open and configure

Select Novel Writer in the activity bar to open the writing workspace as a dockable view tab (you can keep it tabbed with Code Editor / **代码编辑器** or split them side by side without hiding the left sidebar, preview, or bottom panels). Click the Code Editor (**代码编辑器**) tab—or open any file from Explorer—to return to your scripts; both views preserve their unsaved drafts. While Novel Writer is focused, `Ctrl/Cmd+S` saves the manuscript and `Ctrl/Cmd+,` opens writing settings.

Configure DeepSeek first (supporting `deepseek-v4-pro` and `deepseek-flash`), with independent model and reasoning-effort settings for writing experts/chat versus QuaScript adaptation; add Tavily when you need external research. Model requests require network access and provider quota, so review the project notes and text you intend to send before starting a run. Novel Writer runs only inside the editor and is never bundled into your game as a runtime plugin.

## Start from a project or QuaScript

Create a project-linked writing task with your goals, target length, constraints, and allowed edits. Existing worldbuilding, character profiles, and outlines remain intact as context; Link and Fill Settings (**关联并补齐设定**) can fill in missing background details without silently overwriting what you already wrote.

Clicking Rewrite from QS (**从 QS 改写**) in the top toolbar captures the current Monaco buffer or selection—including unsaved edits—along with its file path, UTF-16 range, and revision snapshot, and opens the Write to Project (**写入项目**) manuscript dialog. From that dialog, you can either edit and preview changes directly or click Create AI Rewrite Task (**建立 AI 改写任务**) in the footer to prefill the new-task form with the captured prose, structure-preserving revision instructions, and extracted project seeds (persisting the source link with the task). If the underlying `.qs` file changes before you write back, the editor asks you to recapture or resolve the conflict.

Stage reviews and outline checks still run even when project settings are already supplied. Streaming output during generation is provisional; only saved structured results become actionable artifacts.

## Review, regenerate, and write back

Read through the generated artifacts, add revision notes or regenerate individual stages, and click Write to Project (**写入项目**) on an artifact to open the manuscript and diff dialog (closing it preserves your session draft under Continue Manuscript / **继续稿件** in the toolbar). Under Write Mode (**写入方式**), choose Create New File (**新建文件**), Append to End (**追加到末尾**), or Update Original (**更新原稿**)—which maps paragraphs back to source anchors and variable plans to preserve TypeScript blocks, staging commands, choices, and story metadata—then click Preview Changes (**预览修改**) to run compiler diagnostics before clicking Apply to Project (**应用到项目**).

Applying validates the project identity, editor buffer, disk revision, and target range. The output lands as an undoable Monaco draft and updates disk, indexes, and previews only when you save normally (it never mutates live game state). New scene files still need to be wired into your project's story entry.

Clean compilation checks syntax only, not narrative pacing, character motivation, or runtime branch logic. Read the generated prose and play through affected choices, jumps, and save restores.

## Save, resume, and trash

By default, writing data lives in `~/.quaengine/novel-writer` (overridable via `NOVEL_WRITER_HOME`), using append-only JSONL logs and snapshots for recovery. Hiding the writing view does not cancel active generation, and closing the editor protects dirty manuscripts and running tasks so saved artifacts and checkpoints can be resumed next time.

Normal deletion moves a task into the app's recoverable trash, whereas Reset (**重置任务**) explicitly clears generated artifacts and history while keeping your base inputs. Do not delete the data directory manually as a substitute for Reset or Cancel.

## Export

Exported ZIP archives include `README.md`, `project.json`, `manifest.json`, `combined.md`, and Markdown/JSON files under `artifacts/`. Exports include `approved` and `draft` items while excluding `needs_review` and `rejected`. **An exported `draft` item has not necessarily passed review.**

Raw tool call logs and provider API keys are excluded from the archive, though project metadata, briefs, and story prose may still contain sensitive material. Inspect the ZIP before sharing it, and do not treat it as a full event-log, credential, or environment backup.
