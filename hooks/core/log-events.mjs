import { activeTask, appendEvent, callerOf, loadFlow, loadState, run, saveState } from './lib.mjs';

const PROVIDER_COMMAND = /(^|[;&|\s(`])(git|gh|glab|az)\s/;
const PROMPT_LIMIT = 2000;
const COMMAND_LIMIT = 500;
const NOTIFICATION_LIMIT = 200;
const SYSTEM_PROMPT = /^\s*<(agent-message|task-notification)[\s>]/;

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
    const flow = loadFlow();
    const released = [];
    let changed = false;
    if (answering) {
      state.awaiting_user = false;
      changed = true;
    }
    for (const [stage, config] of Object.entries(flow.leaders)) {
      const entry = state.stages[stage];
      if (config.strike_limit && entry && entry.consecutive_rejections >= config.strike_limit) {
        entry.consecutive_rejections = 0;
        released.push(stage);
      }
    }
    if (released.length || changed) saveState(task, state);
    if (released.length) appendEvent(task, { event: 'strikes_released', stages: released });
    return;
  }
  if (name === 'PostToolUse' && input.tool_name === 'Bash') {
    const command = String(input.tool_input?.command || '');
    if (PROVIDER_COMMAND.test(command)) {
      appendEvent(task, { event: 'bash_git', ...base, command: command.slice(0, COMMAND_LIMIT) });
    }
  }
});
