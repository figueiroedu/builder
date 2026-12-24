import path from 'node:path';

const PATH_KEYS = ['file_path', 'path', 'notebook_path', 'cwd', 'directory'];
const ABSOLUTE = /(?:^|[\s'"=:(`])((?:~|\/)[^\s'"`;|&()<>]*)/g;
const SYSTEM = ['/dev/null', '/dev/stdout', '/dev/stderr', '/usr/', '/bin/', '/sbin/', '/opt/homebrew/', '/usr/local/', '/etc/', '/System/', '/Library/', '/private/etc/', '/proc/'];

const inside = (p, roots) => roots.some((r) => p === r || p.startsWith(`${r}${path.sep}`));

export function normalize(raw, home) {
  let p = raw.replace(/[),.;:]+$/, '');
  if (p === '~' || p.startsWith('~/')) p = path.join(home, p.slice(1));
  p = path.normalize(p);
  return p.length > 1 ? p.replace(/\/+$/, '') : p;
}

export function escapes(p, { allowed, home, blocked = [] }) {
  if (inside(p, allowed)) return false;
  if (inside(p, blocked)) return true;
  if (p === home || inside(p, [home])) return true;
  if (p.startsWith('/Users/') || p.startsWith('/home/') || p.startsWith('/Volumes/')) return true;
  return !SYSTEM.some((s) => p === s.replace(/\/$/, '') || p.startsWith(s)) && p.split('/').length > 2 && !p.startsWith('/tmp/') && !p.startsWith('/private/tmp/') && !p.startsWith('/var/folders/') && !p.startsWith('/private/var/folders/');
}

export function offendingPaths(tool, input, options) {
  const candidates = [];
  for (const k of PATH_KEYS) if (typeof input?.[k] === 'string' && input[k].startsWith('/')) candidates.push(input[k]);
  if (tool === 'Bash' && typeof input?.command === 'string') {
    for (const m of input.command.matchAll(ABSOLUTE)) candidates.push(m[1]);
  }
  if (tool === 'Glob' && typeof input?.pattern === 'string' && input.pattern.startsWith('/')) candidates.push(input.pattern.split('*')[0]);
  return [...new Set(candidates.map((c) => normalize(c, options.home)))].filter((p) => p.length > 1 && escapes(p, options));
}
