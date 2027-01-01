import fs from 'node:fs';
import path from 'node:path';
import { runDir } from './lib.mjs';

export function isSuperseded(task, flow, leader, agentId) {
  if (!agentId) return false;
  let lines;
  try {
    lines = fs.readFileSync(path.join(runDir(task), 'events.jsonl'), 'utf8').split('\n').filter(Boolean);
  } catch {
    return false;
  }
  const position = flow.pipeline.indexOf(leader);
  const last = flow.leaders[leader].per_repo ? position - 1 : position;
  let started = false;
  for (const line of lines) {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    if (event.event === 'subagent_start' && event.agent_id === agentId) started = true;
    const index = flow.pipeline.indexOf(event.child);
    if (started && event.event === 'dispatch' && index >= 0 && index <= last) return true;
  }
  return false;
}
