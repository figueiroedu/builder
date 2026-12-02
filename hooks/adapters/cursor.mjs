import { emit, readStdin, runGuard } from './base.mjs';

const PERMISSION_EVENTS = new Set(['preToolUse', 'beforeShellExecution', 'subagentStart']);
const TOOL_NAMES = { Shell: 'Bash', Write: 'Write', Delete: 'Write', Task: 'Agent' };

function common(input) {
  const toolInput = input.tool_input || {};
  return {
    harness: 'cursor',
    session_id: input.conversation_id || input.session_id,
    cwd: input.cwd || toolInput.working_directory || process.env.CURSOR_PROJECT_DIR || (input.workspace_roots || [])[0]
  };
}

function normalize(guard, input) {
  const base = common(input);
  const toolInput = input.tool_input || {};
  switch (input.hook_event_name) {
    case 'beforeShellExecution':
      return { ...base, caller_unknown: true, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: input.command } };
    case 'preToolUse': {
      const tool = TOOL_NAMES[input.tool_name] || input.tool_name;
      const file = toolInput.file_path || toolInput.path || toolInput.target_file;
      const mapped = tool === 'Write'
        ? { file_path: file, ...(typeof toolInput.content === 'string' ? { content: toolInput.content } : { new_string: JSON.stringify(toolInput) }) }
        : toolInput;
      return { ...base, caller_unknown: true, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: mapped };
    }
    case 'subagentStart':
      if (guard === 'enforce-graph') {
        return { ...base, caller_unknown: true, hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: input.subagent_type, prompt: input.task } };
      }
      return { ...base, hook_event_name: 'SubagentStart', agent_type: input.subagent_type, agent_id: input.subagent_id };
    case 'subagentStop':
      return {
        ...base,
        hook_event_name: 'SubagentStop',
        agent_type: input.subagent_type,
        last_assistant_message: input.summary || '',
        agent_transcript_path: input.agent_transcript_path,
        stop_hook_active: (input.loop_count || 0) > 0
      };
    case 'stop':
      if (input.status && input.status !== 'completed') return { ...base, hook_event_name: 'Noop' };
      return { ...base, hook_event_name: 'Stop', stop_hook_active: (input.loop_count || 0) > 0 };
    case 'beforeSubmitPrompt':
      return { ...base, hook_event_name: 'UserPromptSubmit', prompt: input.prompt };
    case 'sessionStart':
      return { ...base, hook_event_name: 'SessionStart', source: 'startup' };
    default:
      return { ...base, hook_event_name: input.hook_event_name };
  }
}

function render(outcome, eventName) {
  const permission = PERMISSION_EVENTS.has(eventName);
  if (outcome?.decision === 'deny') return { continue: true, permission: 'deny', user_message: outcome.reason, agent_message: outcome.reason };
  if (outcome?.decision === 'block') return { followup_message: outcome.reason };
  if (outcome?.context) return { additional_context: outcome.context };
  return permission ? { permission: 'allow' } : null;
}

const guard = process.argv[2];
const input = readStdin();
const event = normalize(guard, input);
const outcome = event.hook_event_name === 'Noop' ? null : await runGuard(guard, [event]);
emit(render(outcome, input.hook_event_name));
