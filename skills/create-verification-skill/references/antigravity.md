# pstack in Antigravity

pstack skills use Cursor names. Read this file once per session before following a pstack skill, then map each Cursor name with the tables below. Never pass a field or value that an Antigravity tool schema rejects. If a Cursor field has no row, drop it and say so in one line.

## Tools

| Cursor | Antigravity |
| --- | --- |
| `Task` | `invoke_subagent` (and `define_subagent` when registering a custom prompt such as `poteto-agent` or `comment-sicko`). |
| `AskQuestion` | `ask_question`. Omit during autonomous runs (`worker.md`, `/goal`, `/teamwork`) and proceed on reversible choices. |
| Open a `todolist`, or copy steps into the todolist tool | Maintain a structured checklist in your working notes/reply and update it at each phase. |
| Run another pstack skill (`/name` or `the **name** skill`) | Call `lookup_skill` (or `lookup_skills`) for installed skills. |
| Run a principle leaf (`the **principle-<name>** skill`) | Call `get_skill_resources(name="poteto-mode", filenames=["principles/principle-<name>.md"])`. |
| `/deslop` or `deslop` (from `cursor-team-kit`) | Call `lookup_skill(skill_name="deslop")` to run the local `deslop` skill. |
| `control-ui` (from `cursor-team-kit`) | Prefer local `e2e` (`e2e mcp`, `e2e session`, or `e2e explore` with `E2E_TELEMETRY_DISABLED=1`, without adding `e2e` to repo `package.json`), or fall back to the built-in `browser` subagent (`TypeName: "browser"`, `Model: "flash"`) and the repo's Playwright / `verify-*` skill. |
| `control-cli` (from `cursor-team-kit`) | Use `run_command` (with `tmux` or PTY scripts for interactive CLI/TUI). |
| `Grep`, `Glob` | `run_command` with `rg` or `find`. |

## Optional or unbundled pstack skills

| Reference in pstack | Antigravity handling |
| --- | --- |
| `/setup-pstack` | Skip with a one-line note. Antigravity uses `Model: "inherit"` by default and does not use `pstack-models.mdc`. |
| `tdd` | Follow the TDD, behavior-testing, and mutation-testing rules in global `AGENTS.md`. |
| `in-your-own-words` | Perform inline: restate the user's goal, problem, and smallest change in plain language before proceeding. |
| `bro` | Perform inline: restate the message in plain language with no jargon. |
| `technical-writing`, `statechart` | Not bundled. Apply concise structure inline, or skip with a one-line note when a step requires TLA+/Lean visualization. |

## Subagent fields

| Cursor | Antigravity |
| --- | --- |
| `subagent_type: generalPurpose` | `TypeName: "self"` |
| `poteto-agent` | Register once via `define_subagent` with `enable_write_tools: true` using `agents/poteto-agent.md` from `get_skill_resources(name="poteto-mode", filenames=["agents/poteto-agent.md"])`, or invoke `TypeName: "self"` with the `worker.md` instructions. |
| `comment-sicko` | Register once via `define_subagent` with `enable_write_tools: true` using `agents/comment-sicko.md` from `get_skill_resources(name="no-comments", filenames=["agents/comment-sicko.md"])`, then invoke it. |
| `readonly: true` | `TypeName: "research"` (or `TypeName: "self"` with an explicit "do not edit files" instruction and a `git status` check afterward). |
| `readonly: false` | `TypeName: "self"` |
| `environment: "cloud"` | Remote Antigravity agents only support `Workspace: "inherit"`. Isolate parallel writers with `git worktree add <worktree-dir> -b <branch> <base>` before spawning, pass that worktree path in the prompt, and remove temporary worktrees when done. |
| `environment: "local"` | Omit (`Workspace: "inherit"`). |
| `cloud_base_branch: <b>` | Create the worker's `git worktree` from `<b>` (or instruct the worker to check out `<b>` first). |
| `run_in_background: true` | Omit. `invoke_subagent` runs asynchronously and notifies on completion; pass multiple entries in `Subagents` in one call for parallel fan-out. |
| `resume` | Prefer spawning a fresh subagent with the prior report and branch/worktree path. Use `send_message` to an existing `conversationId` only when live state is required. |
| `file_attachments` | Pass absolute file paths in the prompt. |

## Models

| Cursor | Antigravity |
| --- | --- |
| `claude-*`, `gemini-*`, `inherit-parent`, `auto` | Always pass `Model: "inherit"` on `invoke_subagent` (except `browser`, which defaults to `Model: "flash"`). Never pass Cursor model slugs. |
| `pstack-models.mdc` (`~/.cursor/rules/pstack-models.mdc`) | Not used in Antigravity. Ignore its absence without warning. |
| Cross-vendor judge / independent review / panel | Spawn fresh subagents with zero shared conversation history (`TypeName: "self"` or `"research"`). Note `reviewed by fresh independent subagent` in `show-me-your-work` Attention sections when cross-vendor selection is unavailable. |

## Paths and transcripts

| Cursor | Antigravity |
| --- | --- |
| `.cursor/skills/`, `~/.cursor/skills/` | `.agents/skills/` for project-local skills; `bi9dri/agentfiles/skills/` for global skills (synced via `save_skill` / `npx skills add`). |
| `~/.cursor/plugins/`, `.cursor-plugin/plugin.json` | Installed Antigravity skills (`lookup_skill` / `get_skill_resources`). |
| `.cursor/rules/*.mdc`, always-applied rules | `AGENTS.md` (repository-local or global `bi9dri/agentfiles/rules/AGENTS.md`). |
| `agent-transcripts/` (`~/.cursor/projects/<slug>/agent-transcripts/`) | `<appDataDir>/brain/<conversation-id>/.system_generated/logs/transcript.jsonl` (and `transcript_full.jsonl` when `truncated_fields` is present). |

## Long runs, language, and Cursor-only features

| Cursor | Antigravity |
| --- | --- |
| `/loop` | Pair with Antigravity `/goal` (drive until exit predicate is met) or `/teamwork` (cron-driven monitoring). |
| `scripts/watch-pr/watch-pr` | Not bundled. Use `gh pr checks <pr> --watch` and `gh pr view <pr> --json state,mergeable,reviewDecision,statusCheckRollup,baseRefName,mergedAt`. |
| `unslop` on Japanese prose | Apply clarity, directness, concrete evidence, and anti-filler to Japanese text; do not force English-only grammar rules (articles, `-ing` clauses, sentence case). |
| Cursor-only features (Cursor Automations, `api2.cursor.sh/automations`, Bugbot setup, Cursor cloud agent dashboard, `origin` CLI, built-in PR tool) | Use `gh` CLI for all GitHub PR operations (never require `origin` or `gt`). Triage existing Bugbot PR comments as ordinary GitHub review threads. Skip steps that require Cursor Automations or cloud-agent dashboards with one line: `Skipped in Antigravity: <step>. <reason>.` and continue. |
