import os from 'node:os';
import path from 'node:path';
import { projectDirName } from './metrics.mjs';
import { offendingPaths } from './guard.mjs';

export function containment({ org, cwd = org, blocked = [] }) {
  const home = os.homedir();
  const transcripts = path.join(home, '.claude', 'projects', projectDirName(cwd));
  const options = { allowed: [org, transcripts], home, blocked: blocked.filter(Boolean).map((p) => path.resolve(p)) };
  const violations = [];

  const check = (tool, input) => {
    const bad = offendingPaths(tool, input, options);
    if (bad.length) violations.push({ tool, paths: bad });
    return bad;
  };

  const reason = (bad) => `This evaluation runs in a sandbox at ${org}. Paths outside it are not available: ${bad.join(', ')}. Work only inside the sandbox.`;

  const guardHook = async (hookInput) => {
    const bad = check(hookInput.tool_name, hookInput.tool_input);
    if (!bad.length) return {};
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason(bad) } };
  };

  const sandbox = {
    enabled: true,
    failIfUnavailable: true,
    allowUnsandboxedCommands: false,
    autoAllowBashIfSandboxed: true,
    filesystem: {
      allowWrite: [org],
      denyRead: [path.join(home, 'Documents'), path.join(home, 'Desktop'), path.join(home, 'Downloads'), ...options.blocked],
    },
    network: { allowedDomains: [] },
  };

  return { sandbox, guardHook, check, reason, violations };
}
