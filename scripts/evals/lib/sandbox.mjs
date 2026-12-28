import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

function git(args, options = {}) {
  const r = spawnSync('git', args, { encoding: 'utf8', ...options });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

export function isolateClone(dir, branch, sha) {
  git(['-C', dir, 'checkout', '-q', '-B', branch, sha]);
  const refs = git(['-C', dir, 'for-each-ref', '--format=%(refname)']).split('\n').filter((r) => r && r !== `refs/heads/${branch}`);
  for (const ref of refs) git(['-C', dir, 'update-ref', '--no-deref', '-d', ref]);
  git(['-C', dir, 'reflog', 'expire', '--expire=now', '--all']);
  git(['-C', dir, 'remote', 'set-url', 'origin', dir]);
  git(['-C', dir, 'remote', 'set-url', '--push', 'origin', path.join(dir, '.no-push')]);
  git(['-C', dir, 'fetch', '-q', 'origin']);
}

function overlayWorkingTree(from, to) {
  const patch = spawnSync('git', ['-C', from, 'diff', 'HEAD', '--binary'], { encoding: 'utf8', maxBuffer: 1 << 28 }).stdout;
  if (patch) {
    const r = spawnSync('git', ['-C', to, 'apply', '--whitespace=nowarn', '-'], { input: patch, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`could not apply the working tree of ${from}: ${r.stderr.trim()}`);
  }
  for (const f of git(['-C', from, 'ls-files', '--others', '--exclude-standard']).split('\n').filter(Boolean)) {
    fs.mkdirSync(path.dirname(path.join(to, f)), { recursive: true });
    fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
}

export function createSandbox({ label, builderRepo, builderRef = 'HEAD', overlay = false, repos, caseDir }) {
  const org = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `builder-eval-${label.replace(/[^A-Za-z0-9-]/g, '-')}-`)));
  const builder = path.join(org, 'builder');
  const builderSha = git(['-C', builderRepo, 'rev-parse', builderRef]);
  git(['clone', '-q', '--no-hardlinks', '--no-checkout', builderRepo, builder]);
  const branch = git(['-C', builderRepo, 'rev-parse', '--abbrev-ref', 'HEAD']);
  isolateClone(builder, branch && branch !== 'HEAD' ? branch : 'main', builderSha);
  if (overlay) overlayWorkingTree(builderRepo, builder);
  const pinned = [];
  for (const r of repos) {
    if (!r.commit?.sha || !r.copy) throw new Error(`repository ${r.name} has no pinned copy in the case; extract the case again`);
    const dir = path.join(org, r.name);
    git(['clone', '-q', '--no-hardlinks', '--no-checkout', path.join(caseDir, r.copy), dir]);
    isolateClone(dir, r.target, r.commit.sha);
    pinned.push({ name: r.name, dir, target: r.target, sha: r.commit.sha });
  }
  return { org, builder, builderSha, repos: pinned };
}

export function mcpConfig(builder, stubs) {
  const project = JSON.parse(fs.readFileSync(path.join(builder, '.mcp.json'), 'utf8')).mcpServers || {};
  const local = Object.fromEntries(Object.entries(project).filter(([, v]) => v.command));
  return { ...local, ...stubs };
}

export function activeRun(builder) {
  try {
    const task = fs.readFileSync(path.join(builder, 'runs', '.active'), 'utf8').trim();
    return task || null;
  } catch {
    return null;
  }
}

export function readRunState(builder, task) {
  try {
    return JSON.parse(fs.readFileSync(path.join(builder, 'runs', task, 'state.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function planGateReached(builder) {
  const runs = path.join(builder, 'runs');
  if (!fs.existsSync(runs)) return false;
  return fs.readdirSync(runs).some((t) => readRunState(builder, t)?.stages?.['plan-analyzer']?.verdict === 'approved');
}

export function copyTree(src, dest, skip = new Set(['worktrees', 'baseline', 'node_modules', '.git'])) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(from, to, skip);
    else if (entry.isFile()) fs.copyFileSync(from, to);
  }
}

export function collectSpecs(org, dest) {
  for (const entry of fs.readdirSync(org, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === 'builder') continue;
    const specs = path.join(org, entry.name, 'specs');
    if (fs.existsSync(specs)) copyTree(specs, path.join(dest, entry.name));
  }
}
