# Hook event contract

The guards in `hooks/core/` are tool-independent. Each tool adapter in `hooks/adapters/` turns the tool's native hook payload into one canonical event, runs one guard, and turns the guard's decision back into the tool's native answer.

Command shape, for every tool: `node <builder>/hooks/adapters/<tool>.mjs <guard>`.

## Canonical event (input of every guard)

| Field | Meaning |
|---|---|
| `harness` | `claude`, `codex` or `cursor` |
| `hook_event_name` | `PreToolUse`, `PostToolUse`, `SubagentStart`, `SubagentStop`, `Stop`, `UserPromptSubmit`, `SessionStart` |
| `agent_type` | the agent that is running (the caller); absent on the main thread, which is Root |
| `caller_unknown` | `true` when the tool does not say which agent made a tool call; the caller is then `unknown` |
| `agent_id` | subagent id, when known |
| `session_id` | session id, shared by the main thread and its subagents |
| `cwd` | working directory of the call |
| `tool_name` | `Agent`, `Bash` or `Write`/`Edit` |
| `tool_input` | `subagent_type` (Agent), `command` (Bash), `file_path`, `content`, `old_string`, `new_string` (Write/Edit) |
| `last_assistant_message`, `agent_transcript_path`, `stop_hook_active` | SubagentStop and Stop |
| `prompt` | UserPromptSubmit |
| `source` | SessionStart (`startup`, `resume`, `compact`) |

The field names follow the Claude Code payload, so the Claude adapter passes the payload through unchanged.

## Decision (output of every guard)

| Decision | Meaning | Claude / Codex | Cursor |
|---|---|---|---|
| none | allow | no output | `{"permission":"allow"}` on permission events, else no output |
| `deny` + reason | refuse a tool call or a spawn | `hookSpecificOutput.permissionDecision: "deny"` | `{"permission":"deny", "user_message", "agent_message"}` |
| `block` + reason | do not stop yet; continue with the reason | `{"decision":"block","reason"}` | `{"followup_message": reason}` |
| `allow` + context | add context at session start | `hookSpecificOutput.additionalContext` | `{"additional_context": text}` |

## Native event mapping

| Canonical | Claude | Codex | Cursor |
|---|---|---|---|
| PreToolUse Bash | PreToolUse `Bash` | PreToolUse `Bash` | `beforeShellExecution` |
| PreToolUse Write | PreToolUse `Write`/`Edit` | PreToolUse `apply_patch` (one event per patched file) | `preToolUse` `Write`/`Delete` |
| PreToolUse Agent | PreToolUse `Agent` | PreToolUse `spawn_agent` | `subagentStart` |
| SubagentStart / SubagentStop | same | same | `subagentStart` / `subagentStop` (`summary` as the last message) |
| Stop | Stop | Stop | `stop` |
| UserPromptSubmit | UserPromptSubmit | UserPromptSubmit | `beforeSubmitPrompt` |
| SessionStart | SessionStart | SessionStart | `sessionStart` |

## Unknown caller

When `caller_unknown` is true, the guards keep every rule that does not depend on who calls (always-forbidden git rules, state gates, draft PRs, leader result checks, the running Builder checkout, `state.json` forging) and skip the rules tied to a specific agent (git actors, per-agent write paths, per-Leader executor lists).
