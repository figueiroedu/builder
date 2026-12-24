export function parseArgs(argv, { multi = [] } = {}) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    const value = next === undefined || next.startsWith('--') ? true : (i += 1, next);
    if (multi.includes(key)) (out[key] ??= []).push(value);
    else out[key] = value;
  }
  return out;
}
