import path from 'node:path';
import { builderRoot } from '../core/lib.mjs';
import { claudeStyle, emit, readStdin, runGuard } from './base.mjs';

const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;
const TOOL_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

function patchFiles(patch) {
  return [...String(patch || '').matchAll(PATCH_FILE)].map((match) => match[1].trim());
}

function normalize(input) {
  const base = { ...input, harness: 'codex' };
  if (!TOOL_EVENTS.has(input.hook_event_name)) return [base];
  base.caller_unknown = true;
  const toolInput = input.tool_input || {};
  if (input.tool_name === 'apply_patch') {
    const patch = String(toolInput.command || '');
    const files = patchFiles(patch);
    const targets = files.length ? files : [path.join(builderRoot(), '.unparsed-patch')];
    return targets.map((file) => ({ ...base, tool_name: 'Edit', tool_input: { file_path: file, old_string: '', new_string: patch } }));
  }
  if (input.tool_name === 'spawn_agent' || input.tool_name === 'Agent') {
    const child = toolInput.agent_type || toolInput.subagent_type || toolInput.agent || toolInput.name;
    return [{ ...base, tool_name: 'Agent', tool_input: { ...toolInput, subagent_type: child } }];
  }
  return [base];
}

const input = readStdin();
const outcome = await runGuard(process.argv[2], normalize(input));
emit(claudeStyle(outcome, input.hook_event_name));
