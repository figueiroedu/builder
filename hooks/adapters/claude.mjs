import { claudeStyle, emit, readStdin, runGuard } from './base.mjs';

const input = readStdin();
const outcome = await runGuard(process.argv[2], [{ ...input, harness: 'claude' }]);
emit(claudeStyle(outcome, input.hook_event_name));
