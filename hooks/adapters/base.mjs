import fs from 'node:fs';
import { execute } from '../core/lib.mjs';

export const GUARDS = ['enforce-git', 'enforce-graph', 'enforce-leader-result', 'enforce-paths', 'guard-root-stop', 'log-events', 'resume-context'];

export function readStdin() {
  try {
    const raw = fs.readFileSync(0, 'utf8');
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function runGuard(guard, events) {
  if (!GUARDS.includes(guard)) {
    process.stderr.write(`unknown guard: ${guard}\n`);
    process.exit(2);
  }
  await import(`../core/${guard}.mjs`);
  for (const event of events) {
    const result = execute(event);
    if (result) return result;
  }
  return null;
}

export function emit(value) {
  if (value) process.stdout.write(`${JSON.stringify(value)}\n`);
}

export function claudeStyle(outcome, eventName) {
  if (!outcome) return null;
  if (outcome.decision === 'deny') {
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: outcome.reason } };
  }
  if (outcome.decision === 'block') return { decision: 'block', reason: outcome.reason };
  if (outcome.context) return { hookSpecificOutput: { hookEventName: outcome.event || eventName, additionalContext: outcome.context } };
  return null;
}
