import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { UNKNOWN_CALLER, activeTask, builderRepoNames, callerOf, classifyPath, currentBranch, repoIdentity, denyTool, isBuilderTarget, isMaintenance, loadFlow, loadState, patterns, productTerms, run, verdictOf } from './lib.mjs';

const WRAPPERS = new Set(['env', 'command', 'sudo', 'time', 'nohup', 'exec', 'builtin']);
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash']);
const TEXT_SUBCOMMANDS = new Set(['commit', 'commit-tree', 'tag', 'notes']);
const PROTECTED_BRANCHES = new Set(['main', 'master', 'trunk', 'develop']);
const FILE_FLAGS = new Set(['-F', '--file', '--body-file', '--message-file', '--description-file']);

function stripHeredocs(command) {
  let out = command;
  for (;;) {
    const match = out.match(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/);
    if (!match) return out;
    const afterMarker = match.index + match[0].length;
    const lineEnd = out.indexOf('\n', afterMarker);
    if (lineEnd === -1) return out.slice(0, afterMarker);
    const lines = out.slice(lineEnd + 1).split('\n');
    const endIndex = lines.findIndex((line) => line.trim() === match[2]);
    const rest = endIndex === -1 ? '' : lines.slice(endIndex + 1).join('\n');
    out = `${out.slice(0, afterMarker)}${out.slice(afterMarker, lineEnd)}\n${rest}`.replace(match[0], '');
  }
}

function tokenize(command) {
  const segments = [];
  let tokens = [];
  let current = '';
  let has = false;
  let quote = null;
  const pushToken = () => {
    if (has) tokens.push(current);
    current = '';
    has = false;
  };
  const pushSegment = () => {
    pushToken();
    if (tokens.length) segments.push(tokens);
    tokens = [];
  };
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (quote === '"' && c === '\\' && i + 1 < command.length) current += command[(i += 1)];
      else current += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      has = true;
    } else if (c === '\\' && i + 1 < command.length) {
      current += command[(i += 1)];
      has = true;
    } else if (c === ' ' || c === '\t') {
      pushToken();
    } else if (c === '\n' || c === ';') {
      pushSegment();
    } else if (c === '&' || c === '|') {
      if (command[i + 1] === c) i += 1;
      pushSegment();
    } else {
      current += c;
      has = true;
    }
  }
  pushSegment();
  return segments;
}

function nestedCommands(command) {
  const inner = [];
  for (const match of command.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) inner.push(match[1] ?? match[2]);
  return inner;
}

function parse(command, depth = 0) {
  const out = [];
  if (depth > 3) return out;
  const stripped = stripHeredocs(command);
  for (const tokens of tokenize(stripped)) {
    let i = 0;
    while (i < tokens.length && (/^[A-Za-z_]\w*=/.test(tokens[i]) || WRAPPERS.has(tokens[i]))) i += 1;
    const words = tokens.slice(i);
    if (!words.length) continue;
    out.push(words);
    const shell = path.basename(words[0]);
    const flag = words.indexOf('-c');
    if (SHELLS.has(shell) && flag > 0 && words[flag + 1]) out.push(...parse(words[flag + 1], depth + 1));
    if (shell === 'eval' && words[1]) out.push(...parse(words.slice(1).join(' '), depth + 1));
  }
  for (const inner of nestedCommands(stripped)) out.push(...parse(inner, depth + 1));
  return out;
}

function expandVariables(text, vars) {
  return text.replace(/\$\{?([A-Za-z_]\w*)\}?/g, (whole, name) => vars[name] ?? whole);
}

function assignedVariables(command) {
  const vars = { TMPDIR: os.tmpdir(), HOME: os.homedir() };
  for (const match of command.matchAll(/(?:^|[\s;&|(])([A-Za-z_]\w*)=(['"]?)([^\s;&|'"]+)\2/g)) vars[match[1]] = expandVariables(match[3], vars);
  return vars;
}

function gitInfo(words) {
  if (path.basename(words[0]) !== 'git') return null;
  let dir = null;
  const config = [];
  let i = 1;
  while (i < words.length) {
    const word = words[i];
    if (word === '-C') {
      dir = words[i + 1];
      i += 2;
    } else if (word === '-c') {
      config.push(words[i + 1] || '');
      i += 2;
    } else if (word.startsWith('--work-tree=')) {
      dir = word.slice('--work-tree='.length);
      i += 1;
    } else if (word.startsWith('-')) {
      i += 1;
    } else {
      break;
    }
  }
  return { sub: words[i], args: words.slice(i + 1), dir, config };
}

function providerInfo(words) {
  const [cli, ...rest] = words;
  const positional = rest.filter((word) => !word.startsWith('-'));
  if (cli === 'gh' && positional[0] === 'pr') return { cli, sub: positional[1], args: rest, kind: 'pr' };
  if (cli === 'glab' && ['mr', 'merge-request'].includes(positional[0])) return { cli, sub: positional[1], args: rest, kind: 'pr' };
  if (cli === 'az' && positional[0] === 'repos' && positional[1] === 'pr') return { cli, sub: positional[2], args: rest, kind: 'pr' };
  if (['gh', 'glab', 'az'].includes(cli) && ['api', 'rest'].includes(positional[0])) return { cli, sub: positional[0], args: rest, kind: 'api' };
  return null;
}

function hasFlagValue(args, flag, value) {
  const index = args.findIndex((arg) => arg === flag || arg.startsWith(`${flag}=`));
  if (index === -1) return false;
  const inline = args[index].includes('=') ? args[index].split('=')[1] : args[index + 1];
  return String(inline).toLowerCase() === value;
}

function isRebase(info) {
  if (info.sub === 'rebase') return true;
  if (info.sub !== 'pull') return false;
  if (info.config.some((entry) => /^pull\.rebase=(true|merges|interactive)$/i.test(entry))) return true;
  return info.args.some((arg) => arg === '-r' || (arg.startsWith('--rebase') && arg !== '--rebase=false'));
}

function pullWithoutExplicitMerge(info) {
  if (info.sub !== 'pull') return false;
  if (info.config.some((entry) => /^pull\.rebase=false$/i.test(entry))) return false;
  return !info.args.some((arg) => ['--no-rebase', '--rebase=false', '--ff-only'].includes(arg));
}

function isForcePush(info) {
  if (info.sub !== 'push') return false;
  return info.args.some((arg) => arg.startsWith('--force') || /^-[A-Za-z]*f[A-Za-z]*$/.test(arg) || /^\+|:\+/.test(arg));
}

function isMerge(provider) {
  if (provider.kind === 'api') return provider.args.some((arg) => /\/merge(\/|\?|$)/.test(arg));
  if (provider.sub === 'merge') return true;
  if (provider.cli === 'az' && provider.sub === 'update') {
    return provider.args.includes('--auto-complete') || hasFlagValue(provider.args, '--status', 'completed');
  }
  return false;
}

function isReady(provider) {
  if (provider.kind !== 'pr') return false;
  if (provider.cli === 'gh') return provider.sub === 'ready' && !provider.args.includes('--undo');
  if (provider.cli === 'glab') return provider.sub === 'update' && provider.args.includes('--ready');
  return provider.sub === 'update' && hasFlagValue(provider.args, '--draft', 'false');
}

const PR_READS = new Set(['view', 'list', 'checks', 'diff', 'status', 'show']);
const API_FIELDS = new Set(['-f', '-F', '--field', '--raw-field', '--input', '--body']);

function providerReads(provider) {
  const { args } = provider;
  if (provider.kind === 'pr') return PR_READS.has(provider.sub);
  const index = args.findIndex((arg) => arg === '-X' || arg === '--method' || arg.startsWith('--method='));
  if (index !== -1) return String(args[index].includes('=') ? args[index].split('=')[1] : args[index + 1]).toUpperCase() === 'GET';
  if (args.includes('graphql')) return !args.some((arg) => /\bmutation\b/.test(arg));
  return !args.some((arg) => API_FIELDS.has(arg.split('=')[0]));
}

function providerRepo(provider) {
  const { args } = provider;
  const index = args.findIndex((arg) => arg === '-R' || arg === '--repo' || arg.startsWith('--repo='));
  if (index !== -1) return (args[index].includes('=') ? args[index].split('=')[1] : args[index + 1]) || null;
  for (const arg of args) {
    const rest = arg.match(/(?:^|\/)repos\/([^/\s]+)\/([^/\s?]+)/);
    if (rest) return `${rest[1]}/${rest[2]}`;
    const graph = arg.match(/repository\s*\(\s*owner\s*:\s*"([^"]+)"\s*,\s*name\s*:\s*"([^"]+)"/);
    if (graph) return `${graph[1]}/${graph[2]}`;
  }
  return null;
}

function providerTargetsBuilder(provider, cwd) {
  const repo = providerRepo(provider);
  if (!repo || repo.includes('{')) return classifyPath(cwd).kind !== 'other';
  return builderRepoNames().has(repo.split('/').pop().toLowerCase());
}

function isDraftCreate(provider) {
  const { args, cli } = provider;
  if (cli === 'gh' && args.some((arg) => arg === '-d' || /^-[A-Za-z]*d[A-Za-z]*$/.test(arg))) return true;
  const index = args.findIndex((arg) => arg === '--draft' || arg.startsWith('--draft='));
  if (index === -1) return false;
  return !hasFlagValue(args, '--draft', 'false') && String(args[index + 1]).toLowerCase() !== 'false';
}

function stagesSpecs(info, cwd) {
  if (!['add', 'stage'].includes(info.sub)) return false;
  const identity = fs.existsSync(cwd) ? repoIdentity(cwd) : null;
  const top = identity ? identity.checkout || identity.root : cwd;
  return info.args.some((arg) => {
    if (arg.startsWith('-')) return false;
    const rel = path.relative(top, path.resolve(cwd, arg.replace(/^:\(top\)/, top + path.sep)));
    return /^specs([\\/]|$)/.test(rel);
  });
}

function evidenceFiles(root) {
  const specs = path.join(root, 'specs');
  const found = [];
  const walk = (dir, inEvidence, depth) => {
    if (depth > 8 || found.length > 5000) return;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, inEvidence || entry.name === 'evidence', depth + 1);
      else if (entry.isFile() && inEvidence) found.push(full);
    }
  };
  if (fs.existsSync(specs)) walk(specs, false, 0);
  return found;
}

function stagedEvidence(dir) {
  const identity = fs.existsSync(dir) ? repoIdentity(dir) : null;
  if (!identity) return null;
  const files = evidenceFiles(identity.root);
  if (!files.length) return null;
  const git = (args, input) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
  try {
    const staged = git(['diff', '--cached', '--raw', '--no-abbrev', '--diff-filter=ACMR', '-z']).split('\0');
    const blobs = new Map();
    for (let i = 0; i + 1 < staged.length; i += 1) {
      const meta = staged[i].match(/^:\d+ \d+ [0-9a-f]+ ([0-9a-f]+) ([ACMR])\d*$/);
      if (!meta) continue;
      const file = meta[2] === 'C' || meta[2] === 'R' ? staged[i + 2] : staged[i + 1];
      blobs.set(meta[1], file);
      i += meta[2] === 'C' || meta[2] === 'R' ? 2 : 1;
    }
    if (!blobs.size) return null;
    const hashes = git(['hash-object', '--stdin-paths'], files.join('\n') + '\n').trim().split('\n');
    for (const hash of hashes) if (blobs.has(hash)) return blobs.get(hash);
  } catch {
    return null;
  }
  return null;
}

function stagesFiles(info) {
  if (['add', 'stage'].includes(info.sub)) return true;
  if (info.sub === 'apply') return info.args.some((arg) => ['--cached', '--index'].includes(arg));
  return info.sub === 'commit' && info.args.some((arg) => arg === '--all' || /^-[A-Za-z]*a/.test(arg));
}

function stagingNeedsCheck(dir) {
  const identity = fs.existsSync(dir) ? repoIdentity(dir) : null;
  return classifyPath(dir).kind !== 'other' || Boolean(identity && evidenceFiles(identity.root).length);
}

function pushesProtected(info, extra = []) {
  const blocked = new Set([...PROTECTED_BRANCHES, ...extra]);
  return info.args.some((arg) => {
    if (arg.startsWith('-')) return false;
    const target = arg.includes(':') ? arg.split(':').pop() : arg;
    return blocked.has(target.replace(/^refs\/heads\//, ''));
  });
}

function pushesTarget(state, write) {
  const targets = Object.values(state.repos || {}).map((repo) => repo?.target).filter(Boolean);
  const branch = currentBranch(write.target);
  const positional = write.git.args.filter((arg) => !arg.startsWith('-'));
  const blocked = new Set([...PROTECTED_BRANCHES, ...targets]);
  if (positional.length <= 1 && branch && blocked.has(branch)) return true;
  return pushesProtected(write.git, targets);
}

const MESSAGE_FLAGS = new Set(['-m', '--message', '-t', '--title', '-b', '--body', '--description', '-f', '--field', '--raw-field']);

function messageTexts(words) {
  const texts = [];
  words.forEach((word, i) => {
    if (word.startsWith('--') && word.includes('=')) {
      const [flag, ...rest] = word.split('=');
      if (MESSAGE_FLAGS.has(flag)) texts.push(rest.join('='));
      return;
    }
    if (MESSAGE_FLAGS.has(word) && words[i + 1] !== undefined) {
      texts.push(words[i + 1]);
      return;
    }
    const short = word.match(/^-([mtb])(.+)$/);
    if (short) texts.push(short[2]);
  });
  return texts;
}

function feedsGitOrProvider(command, index) {
  const end = command.indexOf('\n', index);
  const opener = command.slice(command.lastIndexOf('\n', index) + 1, end === -1 ? command.length : end).replace(/<<-?\s*(['"]?)[A-Za-z_]\w*\1/g, ' ');
  return tokenize(opener).some((tokens) => {
    let i = 0;
    while (i < tokens.length && (/^[A-Za-z_]\w*=/.test(tokens[i]) || WRAPPERS.has(tokens[i]))) i += 1;
    const words = tokens.slice(i);
    return words.length > 0 && Boolean(gitInfo(words) || providerInfo(words));
  });
}

function heredocBodies(command) {
  const bodies = [];
  for (const match of command.matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1[^\n]*\n([\s\S]*?)\n\s*\2\s*(\n|$)/g)) {
    if (feedsGitOrProvider(command, match.index)) bodies.push(match[3]);
  }
  return bodies;
}

function fileTexts(words, cwd) {
  const texts = [];
  words.forEach((word, i) => {
    const inline = word.includes('=') ? word.split('=') : null;
    const flag = inline ? inline[0] : word;
    const file = inline ? inline.slice(1).join('=') : words[i + 1];
    if (FILE_FLAGS.has(flag) && file && file !== '-') {
      try {
        texts.push(fs.readFileSync(path.resolve(cwd, file), 'utf8'));
      } catch {
        return;
      }
    }
  });
  return texts;
}

function termPattern(term) {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'iu');
}

function mentionChecks(flow, dir, builderRepo = classifyPath(dir).kind !== 'other') {
  const keys = builderRepo ? flow.git.mention_scope.builder_repo : flow.git.mention_scope.product_repos;
  return keys.flatMap((key) => {
    if (key === 'product_terms') return productTerms().map((term) => ({ pattern: termPattern(term), term }));
    return patterns(flow.git[key]).map((pattern) => ({ pattern, term: null }));
  });
}

function findMention(flow, dir, texts, productOnly = false, builderRepo = undefined) {
  const checks = mentionChecks(flow, dir, builderRepo).filter((check) => !productOnly || check.term);
  for (const body of texts) {
    for (const check of checks) {
      if (!check.pattern.test(body)) continue;
      if (check.term) return `a product or run detail must never be written to the Builder repository (matched ${check.term}); keep it in runs/<task>/improvement-evidence.md`;
      return `the harness or the model must never be mentioned (matched ${check.pattern.source})`;
    }
  }
  return null;
}

function createdBranches(info) {
  const { sub, args } = info;
  const valueOf = (flags) => {
    const index = args.findIndex((arg) => flags.includes(arg));
    return index === -1 ? [] : [args[index + 1]].filter(Boolean);
  };
  if (sub === 'checkout') return valueOf(['-b', '-B', '--orphan']);
  if (sub === 'switch') return valueOf(['-c', '-C', '--create', '--force-create', '--orphan']);
  if (sub === 'worktree' && args[0] === 'add') return valueOf(['-b', '-B']);
  if (sub === 'branch' && !args.some((arg) => /^(-[dDlrav]|--(delete|list|show-current|remotes|all|contains|merged|no-merged|points-at|set-upstream-to|unset-upstream))/.test(arg))) {
    return args.filter((arg) => !arg.startsWith('-'));
  }
  return [];
}

function stagedAdditions(dir) {
  try {
    const diff = execFileSync('git', ['-C', dir, 'diff', '--cached', '--no-color', '--no-ext-diff', '-U0'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 });
    return diff.split('\n').filter((line) => line.startsWith('+') && !line.startsWith('+++')).map((line) => line.slice(1)).join('\n');
  } catch {
    return '';
  }
}

function requirementMet(flow, state, requirement) {
  if (requirement === 'plan_approved') return state.plan_approved === true;
  if (requirement.endsWith('_approved')) {
    return verdictOf(flow, state, requirement.slice(0, -'_approved'.length).replace(/_/g, '-')) === 'approved';
  }
  return false;
}

const INTERPRETER = /^(python[\d.]*|node|nodejs|perl|ruby|bun|deno)$/;
const CODE_FLAGS = new Set(['-c', '-e', '-E', '--eval', '-p', '--print']);
const WRITE_CODE = /\bopen\s*\([^)]*,\s*(mode\s*=\s*)?['"][^'"]*[wax+]|\.write_(text|bytes)\s*\(|\b(write|append)File(Sync)?\s*\(|\bcreateWriteStream\s*\(|\bos\.(replace|rename)\s*\(|\bshutil\.(copy\w*|move)\s*\(|\bFile\.write\s*\(/;
const MAX_SCRIPT = 256 * 1024;

function allowedDirs(flow) {
  return (flow.shell_writes?.allowed_dirs || []).map((dir) => (dir === '<os temp dir>' ? os.tmpdir() : dir));
}

function isTemporary(flow, cwd, target) {
  const abs = path.resolve(cwd, target);
  const inside = allowedDirs(flow).some((dir) => abs === dir || abs.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep));
  if (!inside || abs.startsWith(`/dev${path.sep}`)) return inside;
  return !repoIdentity(path.dirname(abs));
}

function redirectTargets(command) {
  const targets = [];
  let quote = null;
  for (let i = 0; i < command.length; i += 1) {
    const c = command[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (quote === '"' && c === '\\') i += 1;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === '\\') {
      i += 1;
      continue;
    }
    if (c !== '>' || command[i - 1] === '<' || command[i - 1] === '=') continue;
    let j = i + 1;
    if (command[j] === '>' || command[j] === '|') j += 1;
    if (command[j] === '&' || command[j] === '(') continue;
    while (command[j] === ' ' || command[j] === '\t') j += 1;
    let word = '';
    let inner = null;
    while (j < command.length) {
      const d = command[j];
      if (inner) {
        if (d === inner) inner = null;
        else word += d;
      } else if (d === "'" || d === '"') {
        inner = d;
      } else if (/[\s;&|<>()]/.test(d)) {
        break;
      } else {
        word += d;
      }
      j += 1;
    }
    if (word) targets.push(word);
    i = j - 1;
  }
  return targets;
}

function heredocsWithOpener(command) {
  const found = [];
  for (const match of command.matchAll(/<<-?\s*(['"]?)([A-Za-z_]\w*)\1/g)) {
    const end = command.indexOf('\n', match.index);
    if (end === -1) continue;
    const opener = command.slice(command.lastIndexOf('\n', match.index) + 1, end).replace(/<<-?\s*(['"]?)[A-Za-z_]\w*\1/g, ' ');
    const lines = command.slice(end + 1).split('\n');
    const close = lines.findIndex((line) => line.trim() === match[2]);
    found.push({ opener, body: (close === -1 ? lines : lines.slice(0, close)).join('\n') });
  }
  return found;
}

function readScript(flow, cwd, file) {
  if (!file || !isTemporary(flow, cwd, file)) return null;
  try {
    const abs = path.resolve(cwd, file);
    if (fs.statSync(abs).size > MAX_SCRIPT) return null;
    return fs.readFileSync(abs, 'utf8');
  } catch {
    return null;
  }
}

function shellWriteProblem(flow, command, cwd, depth = 0) {
  if (depth > 3) return null;
  const stripped = stripHeredocs(command);
  const vars = assignedVariables(stripped);
  for (const raw of redirectTargets(stripped)) {
    const target = expandVariables(raw, vars);
    if (target.includes('$')) continue;
    if (!isTemporary(flow, cwd, target)) return `a redirection writes ${target}`;
  }
  for (const words of parse(command)) {
    const name = path.basename(words[0]);
    const args = words.slice(1);
    if (name === 'sed' && args.some((arg) => /^-[A-Za-z]*i/.test(arg) || arg.startsWith('--in-place'))) return 'sed edits a file in place';
    if (name === 'perl' && args.some((arg) => /^-[A-Za-z]*i/.test(arg))) return 'perl edits a file in place';
    if (name === 'tee') {
      const file = args.find((arg) => !arg.startsWith('-') && !isTemporary(flow, cwd, arg));
      if (file) return `tee writes ${file}`;
    }
    if (SHELLS.has(name)) {
      const flag = args.indexOf('-c');
      if (flag !== -1 && args[flag + 1]) {
        const nested = shellWriteProblem(flow, args[flag + 1], cwd, depth + 1);
        if (nested) return nested;
      } else {
        const script = readScript(flow, cwd, args.find((arg) => !arg.startsWith('-')));
        const nested = script && shellWriteProblem(flow, script, cwd, depth + 1);
        if (nested) return nested;
      }
    }
    if (INTERPRETER.test(name)) {
      const flag = args.findIndex((arg) => CODE_FLAGS.has(arg));
      const code = flag !== -1 ? args[flag + 1] : readScript(flow, cwd, args.find((arg) => !arg.startsWith('-')));
      if (code && WRITE_CODE.test(code)) return `a ${name} script writes a file`;
    }
  }
  for (const { opener, body } of heredocsWithOpener(command)) {
    const commands = tokenize(opener).map((tokens) => path.basename(tokens.find((token) => !/^[A-Za-z_]\w*=/.test(token) && !WRAPPERS.has(token)) || ''));
    if (commands.some((name) => SHELLS.has(name))) {
      const nested = shellWriteProblem(flow, body, cwd, depth + 1);
      if (nested) return nested;
    } else if (commands.some((name) => INTERPRETER.test(name) || name === 'cat' || name === 'tee')) {
      if (WRITE_CODE.test(body)) return 'an inline script writes a file';
      if (/\.(sh|bash|zsh)\b/.test(opener)) {
        const nested = shellWriteProblem(flow, body, cwd, depth + 1);
        if (nested) return nested;
      }
    }
  }
  return null;
}

function analyze(input, flow) {
  const command = String(input.tool_input?.command || '');
  const caller = callerOf(input);
  if ((flow.shell_writes?.refused_for || []).includes(caller)) {
    const write = shellWriteProblem(flow, command, input.cwd || process.cwd());
    if (write) return `${caller} creates and changes files only with the Write and Edit tools (${write}); the shell may write only temporary files`;
  }
  const maintenance = isMaintenance(input, flow);
  const task = activeTask();
  const state = task && !maintenance ? loadState(task) : null;
  let cwd = input.cwd || process.cwd();
  const writes = [];
  const staged = new Set();
  const vars = assignedVariables(stripHeredocs(command));

  for (const raw of parse(command)) {
    const words = raw.map((word) => expandVariables(word, vars));
    if (words[0] === 'cd' && words[1]) {
      cwd = path.resolve(cwd, words[1]);
      continue;
    }
    const git = gitInfo(words);
    const provider = git ? null : providerInfo(words);
    if (!git && !provider) continue;

    if (git) {
      if (isRebase(git)) return 'rebase is forbidden';
      if (pullWithoutExplicitMerge(git)) return 'git pull must not depend on the pull.rebase setting; use git pull --no-rebase origin <branch>';
      if (isForcePush(git)) return 'force push is forbidden';
      const target = git.dir ? path.resolve(cwd, git.dir) : cwd;
      if (stagesSpecs(git, target)) return 'specs/ must never be staged';
      if (TEXT_SUBCOMMANDS.has(git.sub)) {
        const hit = findMention(flow, target, [...messageTexts(words), ...fileTexts(words, target), ...heredocBodies(command)]);
        if (hit) return hit;
      }
      const branchHit = findMention(flow, target, createdBranches(git), true);
      if (branchHit) return branchHit;
      if (stagesFiles(git)) staged.add(target);
      if (git.sub === 'commit' && staged.has(target) && stagingNeedsCheck(target)) {
        return 'stage and commit in separate commands: what a command stages can only be checked before the next one runs';
      }
      if (git.sub === 'commit') {
        const evidence = stagedEvidence(target);
        if (evidence) return `evidence files are never committed to any branch (${evidence} is a copy of a file under specs/<task>/evidence/); attach them to the pull request through the browser with the pr-evidence skill`;
      }
      if (git.sub === 'commit' && classifyPath(target).kind !== 'other') {
        const diffHit = findMention(flow, target, [stagedAdditions(target)], true);
        if (diffHit) return diffHit;
      }
      if (['commit', 'push'].includes(git.sub)) writes.push({ action: git.sub, target, git, provider: null, words });
      continue;
    }

    if (isMerge(provider)) return 'merging a pull request is forbidden';
    if (isReady(provider)) return 'marking a pull request ready for review is forbidden';
    if (providerReads(provider)) continue;
    const hit = findMention(flow, cwd, [...messageTexts(words), ...fileTexts(words, cwd), ...heredocBodies(command)], false, providerTargetsBuilder(provider, cwd));
    if (hit) return hit;
    if (provider.kind === 'pr' && ['create', 'edit', 'update'].includes(provider.sub)) {
      writes.push({ action: `pr ${provider.sub}`, target: cwd, git: null, provider, words });
    }
  }

  if (!state) return null;
  for (const write of writes) {
    const problem = gateWrite(flow, state, caller, write);
    if (problem) return problem;
  }
  return null;
}

function gateWrite(flow, state, caller, write) {
  const { kind, abs } = classifyPath(write.target);
  const target = kind === 'builder-worktree' && isBuilderTarget(state, abs);
  if (kind.startsWith('builder') && !target) {
    if (caller !== UNKNOWN_CALLER && !flow.git.builder_repo_actors.includes(caller)) return `"${caller}" cannot ${write.action} in the builder repository`;
    if (kind === 'builder-main') return `${write.action} in the running builder checkout is forbidden; use a separate worktree and branch`;
    const branch = currentBranch(abs);
    if (write.action === 'commit' && branch && PROTECTED_BRANCHES.has(branch)) return `commit on "${branch}" is forbidden; use a dedicated branch`;
    if (write.action === 'push') {
      const positional = write.git.args.filter((arg) => !arg.startsWith('-'));
      const implicit = positional.length <= 1 && branch && PROTECTED_BRANCHES.has(branch);
      if (implicit || pushesProtected(write.git)) {
        return 'push to a protected branch is forbidden; changes reach the builder only through a pull request';
      }
    }
    return null;
  }
  if (caller !== UNKNOWN_CALLER && !flow.git.product_repo_actors.includes(caller)) {
    return `"${caller}" cannot ${write.action} in a product repository; only ${flow.git.product_repo_actors.join(', ')} can`;
  }
  const missing = flow.git.requires.filter((requirement) => !requirementMet(flow, state, requirement));
  if (missing.length) return `${write.action} requires: ${missing.join(', ')}`;
  if (write.action === 'push' && pushesTarget(state, write)) return 'push to the target or a protected branch is forbidden; push the task branch and open a pull request';
  if (write.action === 'pr create' && !isDraftCreate(write.provider)) return 'pull requests must be opened as draft';
  return null;
}

run((input) => {
  if (input.tool_name && input.tool_name !== 'Bash') return;
  const problem = analyze(input, loadFlow());
  if (problem) denyTool(problem);
}, { failClosed: true });
