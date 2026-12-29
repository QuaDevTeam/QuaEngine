---
title: "Workspace, settings, and tools"
description: "Run commands from one palette, arrange fixed navigation and docked views, configure appearance, and use search, terminals, and Git."
order: 4
---

## Command palette and quick open

Click the search box in the middle of the titlebar, or press `Ctrl/Cmd+P`, and type a file name to open it. The same box accepts two prefixes:

- `>` lists every command. `Ctrl/Cmd+Shift+P` and `F1` go straight there, with or without an open project. Recently used commands come first, and each row shows its shortcut.
- `:` jumps to a line in the current file, such as `:48` or `:48:3`. Clicking the line and column in the status bar does the same.

The arrows on the left of the titlebar go back and forward through the files and cursor positions you have visited. When no project is open, the editor area lists recent projects so you can reopen one with a click.

## File tabs

A single click in Explorer opens a file in a preview tab, shown in italics, and the next single click reuses that tab. Double-click the file or the tab, or start editing, to keep it. To open a new tab on every click, turn off Preview tabs (**预览标签页**) in Settings.

Drag tabs to reorder them. Their context menu can close other tabs, close tabs to the right, or keep a preview tab. Press `Ctrl/Cmd+Shift+T` to reopen a closed file at its last cursor position.

## Navigation and docking

Explorer, Search, Source Control, and Story Outline live in a fixed left sidebar switched from the activity bar. They cannot be dragged, split, or merged, though you can resize the sidebar using its divider, arrow keys, or a double-click reset. Click the active icon again, or press `Ctrl/Cmd+B`, to collapse the sidebar and give the code more room.

Code tabs, preview panes, statement properties, and tool panels are freely dockable. Drag a tab to the center of a group to merge it, or to an edge to split; right-click or press `Shift+F10` for the same actions. Closing a panel simply hides it; reopen any view from the titlebar layout icon's View (**视图**) picker by searching its name, English ID, or category.

The right side of the titlebar provides toggle buttons for the sidebar, bottom panel, and preview alongside the Open Views (**打开视图**) layout picker. A hidden group returns to its previous position with the same tab order and active tab. Each dock group's top-right corner has a Maximize Group (**最大化分组**) button (plus a Hide Panel / **隐藏面板** chevron on tool and preview groups). Running Reset Layout (**重置布局**) from the View picker restores the default arrangement while keeping all open drafts, terminal sessions, and running plugin instances intact.

## Settings and appearance

Press `Ctrl/Cmd+,` or click the gear icon in the lower-left corner to open Settings. You can search by keyword, browse by category, filter modified settings, and reset individual options or everything at once.

| Category | Common settings |
| --- | --- |
| Appearance | Qua or Graphite theme, system, light, or dark mode |
| Code editor | Font family, font size, line height, indentation, word wrap, line numbers, minimap, format QuaScript on save (**保存时格式化 QuaScript**) |
| Terminal | Font size, scrollback lines, cursor blink |
| Workspace | Preview tabs (**预览标签页**), control density (**控件密度**), reduced motion, restore workspace layout (**恢复工作区布局**) |

Settings are stored in your editor profile. Changing appearance updates the workbench, Monaco, terminal, and official plugin panels, while leaving your game visuals and Novel Writer's theme untouched. Layout restoration does not resurrect old shell processes or replace crash recovery for unsaved buffers.

## Project search

`Ctrl/Cmd+Shift+F` searches saved files across the project with case sensitivity, whole-word matching, Rust regex, and comma-separated include/exclude globs (such as `**/*.qs, **/*.ts`). Unsaved drafts are not included. Narrow your globs if you hit result, file-size, or timeout limits.

Story Outline jumps directly to indexed scenes and story nodes in source. It is a navigation view only and does not create branch targets or alter game progression.

## Integrated terminal

Press ``Ctrl+` `` to toggle the terminal, or ``Ctrl+Shift+` `` to start a new session. Shells open in the current project root (or your home directory when no project is open). You can switch between sessions, clear output, or terminate processes.

While the terminal is focused, keys like `Ctrl+C` go directly to the shell. Copy and paste use `Command+C/V` on macOS and `Ctrl+Shift+C/V` elsewhere. Switching projects or closing the editor terminates managed sessions and child processes, though detached daemons stay outside that cleanup. Sessions and output do not persist across restarts, and the terminal runs with your normal user permissions rather than a directory sandbox.

## Git changes and branches

If the project does not use Git yet, Source Control offers an Initialize Repository (**初始化仓库**) button. The activity bar icon shows how many files have changed.

Source Control groups merge conflicts, staged changes, and working tree changes with tree or list views, read-only diffs, and inline stage/unstage controls. Click the commit button beside the message box (or press `Ctrl/Cmd+Enter`) to commit staged changes. Save your files first, since Git diffs inspect files on disk only.

Switching branches with unsaved files offers Save All and Switch (**保存全部并切换**), Keep Drafts and Switch (**保留草稿并切换**), or Cancel (**取消**). Normal `git switch` rules determine whether uncommitted disk changes carry over cleanly; if you keep drafts and the target branch modifies the same file, you will be asked to resolve the save conflict afterward. Automatic stash, force checkout, push, and pull are not built in; run those from the integrated terminal.

## Common shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl/Cmd+Shift+P` or `F1` | Command palette |
| `Ctrl/Cmd+P` | Quick open |
| `Ctrl+G` | Go to line |
| macOS: `Ctrl+-` / `Ctrl+Shift+-`<br>Elsewhere: `Alt+←` / `Alt+→` | Go back / forward |
| `Ctrl/Cmd+Shift+E` / `Ctrl/Cmd+Shift+F` | Explorer / project search |
| `Ctrl/Cmd+S` / `Ctrl/Cmd+Shift+S` | Save current / save all |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch document tabs |
| `Ctrl/Cmd+W` / `Ctrl/Cmd+Shift+T` | Close tab / reopen closed tab |
| `Ctrl/Cmd+B` / `Ctrl/Cmd+J` / `Ctrl/Cmd+Alt+B` | Toggle sidebar / bottom panel / preview |
| `Ctrl/Cmd+Shift+G` / `Ctrl/Cmd+Shift+M` | Source Control / Problems |
| `Ctrl/Cmd+Shift+X` / `Ctrl/Cmd+Shift+Y` | Plugins (**插件市场**) / Debug Console (**调试控制台**) |
| `F5` / `Shift+F5` | Run or restart / stop preview |
| `F10` | Advance one step |
| `Ctrl/Cmd+Alt+Enter` | Seek preview from source cursor |
| `Ctrl/Cmd+Shift+B` | Open production build |

The Shortcuts (**快捷键**) category in Settings has the full list. Active focus, terminal capture, and IME composition can affect which shortcuts trigger. Hover over controls to see their exact shortcut tooltips. Continue with [preview and debugging](/docs/en/editor/preview).
