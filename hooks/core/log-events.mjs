import { activeTask, appendEvent, callerOf, loadState, run, saveState } from './lib.mjs';

const PROVIDER_COMMAND = /(^|[;&|\s(`])(git|gh|glab|az)\s/;
const PROMPT_LIMIT = 2000;
const COMMAND_LIMIT = 500;
const NOTIFICATION_LIMIT = 200;
const SYSTEM_PROMPT = /^\s*<(agent-message|task-notification)[\s>]/;
const QUESTION_TOOL = 'AskUserQuestion';

function releaseLimits(state) {
  const released = [];
  for (const [stage, entry] of Object.entries(state.stages)) {
    if (entry?.rejections > 0 || entry?.stalled) {
      entry.rejections = 0;
      entry.stalled = false;
      released.push(stage);
    }
  }
  return released;
}

run((input) => {
  const task = activeTask();
  if (!task) return;
  const state = loadState(task);
  const base = { agent: callerOf(input), stage: state.stage };
  const name = input.hook_event_name;

  if (name === 'SubagentStart') {
    appendEvent(task, { event: 'subagent_start', ...base, agent: input.agent_type, agent_id: input.agent_id });
    return;
  }
  if (name === 'SubagentStop') {
    appendEvent(task, { event: 'subagent_stop', ...base, agent: input.agent_type, agent_id: input.agent_id });
    return;
  }
  if (name === 'UserPromptSubmit') {
    const prompt = String(input.prompt || '');
    if (SYSTEM_PROMPT.test(prompt)) {
      appendEvent(task, { event: 'notification', stage: state.stage, prompt: prompt.slice(0, NOTIFICATION_LIMIT) });
      return;
    }
    const answering = state.awaiting_user === true;
    appendEvent(task, {
      event: 'user_prompt',
      kind: answering ? 'user_answer' : 'correction',
      stage: state.stage,
      prompt: String(input.prompt || '').slice(0, PROMPT_LIMIT)
    });
    if (answering) state.awaiting_user = false;
    const released = releaseLimits(state);
    if (released.length || answering) saveState(task, state);
    if (released.length) appendEvent(task, { event: 'limits_released', stages: released });
    return;
  }
  if (name === 'PostToolUse' && input.tool_name === QUESTION_TOOL) {
    appendEvent(task, {
      event: 'user_prompt',
      kind: 'question_answer',
      stage: state.stage,
      prompt: JSON.stringify(input.tool_response ?? '').slice(0, PROMPT_LIMIT)
    });
    const answering = state.awaiting_user === true;
    if (answering) state.awaiting_user = false;
    const released = releaseLimits(state);
    if (released.length || answering) saveState(task, state);
    if (released.length) appendEvent(task, { event: 'limits_released', stages: released });
    return;
  }
  if (name === 'PostToolUse' && input.tool_name === 'Bash') {
    const command = String(input.tool_input?.command || '');
    if (PROVIDER_COMMAND.test(command)) {
      appendEvent(task, { event: 'bash_git', ...base, command: command.slice(0, COMMAND_LIMIT) });
    }
  }
});
