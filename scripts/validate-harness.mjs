import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFlowDoc } from './diagram.mjs';
import { PALETTE } from '../mods/flow-panel/hooks/palette.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXPECTED_AGENTS = 48;
const EXPECTED_EDGES = 54;
const NAME_FIXES = { 'test-writter': 'test-writer', 'test-executer': 'test-executor' };
const OPTIONAL_EDGES = new Set(['task-finisher>comment-analyzer', 'root>harness-improver']);
const SUPPORT_COLOR = 'yellow';
const LEADER_SECTIONS = ['Scope', 'Validate input', 'Deliverable', 'Executors', 'May', 'May not', 'Returns'];
const SECTIONS = {
  root: ['Does', 'Does not'],
  leader: [...LEADER_SECTIONS, 'Result block'],
  support: LEADER_SECTIONS,
  maintenance: ['Does', 'Does not'],
  executor: ['Objective', 'Receives', 'Must do', 'Deliverable', 'Tools', 'Common rules']
};

function readText(file) {
  return fs.readFileSync(file, 'utf8');
}

export function parseFrontmatter(text) {
  const match = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) return null;
  const data = {};
  for (const line of match[1].split('\n')) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) data[kv[1]] = kv[2].trim();
  }
  return { data, body: match[2] };
}

export function splitTools(value) {
  const tools = [];
  let depth = 0;
  let current = '';
  for (const ch of value || '') {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      tools.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) tools.push(current.trim());
  return tools;
}

function headings(body) {
  return new Set([...body.matchAll(/^#{1,6}\s+(.+?)\s*$/gm)].map((m) => m[1].toLowerCase()));
}

function kebab(name) {
  const slug = name.trim().toLowerCase().replace(/\s+/g, '-');
  return NAME_FIXES[slug] || slug;
}

function parseArrows(text) {
  return text
    .split('\n')
    .map((line) => line.match(/^\|\s*(.+?)\s*\|\s*(.+?)\s*\|\s*(solid|dashed)\s*\|$/))
    .filter(Boolean)
    .map(([, fromName, toName, line]) => {
      const [from, to] = [fromName, toName].map(kebab);
      const key = `${from}>${to}`;
      let kind = 'forward';
      if (OPTIONAL_EDGES.has(key)) kind = 'optional';
      else if (line === 'dashed') kind = 'return';
      return { from, to, kind };
    });
}

export function buildExpected(flow) {
  const nodes = new Map();
  nodes.set(flow.root.name, { layer: 'root', model: flow.root.model, color: null });
  for (const [name, config] of Object.entries(flow.leaders)) {
    nodes.set(name, { layer: 'leader', model: config.model, color: config.color });
    for (const executor of config.executors) {
      nodes.set(executor, { layer: 'executor', model: 'sonnet', color: config.color, leader: name });
    }
  }
  for (const [name, config] of Object.entries(flow.support || {})) {
    nodes.set(name, { layer: 'support', model: config.model, color: SUPPORT_COLOR });
  }
  if (flow.maintenance?.agent) {
    nodes.set(flow.maintenance.agent, { layer: 'maintenance', model: flow.maintenance.model, color: null });
  }
  return nodes;
}

function checkGraph(flow, arrowsText, nodes, errors) {
  const owners = new Map();
  for (const [name, config] of Object.entries(flow.leaders)) {
    for (const executor of config.executors) {
      if (owners.has(executor)) errors.push(`executor "${executor}" belongs to both ${owners.get(executor)} and ${name}`);
      owners.set(executor, name);
    }
  }
  const expected = parseArrows(arrowsText);
  if (expected.length !== EXPECTED_EDGES) errors.push(`board.md Arrows table has ${expected.length} arrows, expected ${EXPECTED_EDGES}`);
  const toKey = (e) => `${e.from}>${e.to}:${e.kind}`;
  const have = new Set(flow.edges.map(toKey));
  const want = new Set(expected.map(toKey));
  if (flow.edges.length !== EXPECTED_EDGES) errors.push(`flow.json has ${flow.edges.length} edges, expected ${EXPECTED_EDGES}`);
  if (have.size !== flow.edges.length) errors.push('flow.json has duplicate edges');
  for (const key of want) if (!have.has(key)) errors.push(`edge missing in flow.json: ${key}`);
  for (const key of have) if (!want.has(key)) errors.push(`edge in flow.json not in board.md: ${key}`);
  for (const edge of flow.edges) {
    for (const end of [edge.from, edge.to]) if (!nodes.has(end)) errors.push(`edge references unknown node "${end}"`);
  }
  for (const stage of flow.pipeline) if (!flow.leaders[stage]) errors.push(`pipeline stage "${stage}" is not a leader`);
  for (const child of flow.root.children) if (!nodes.has(child)) errors.push(`root child "${child}" is not a node`);
  for (const [name, config] of Object.entries(flow.leaders)) {
    const stepped = config.steps.flat();
    for (const executor of stepped) {
      if (!config.executors.includes(executor)) errors.push(`${name} step references unknown executor "${executor}"`);
    }
    for (const executor of config.executors) {
      if (!stepped.includes(executor) && !config.on_demand.includes(executor)) {
        errors.push(`${name} executor "${executor}" is neither in steps nor on_demand`);
      }
    }
  }
}

function checkAgent(name, info, file, flow, errors) {
  const parsed = parseFrontmatter(readText(file));
  const label = `${name}.md`;
  if (!parsed) {
    errors.push(`${label}: missing frontmatter`);
    return;
  }
  const { data, body } = parsed;
  if (data.name !== name) errors.push(`${label}: name must be "${name}"`);
  if (!data.description) errors.push(`${label}: description is required`);
  if (info.model === 'session') {
    if (data.model) errors.push(`${label}: ${info.layer} must not pin a model; it runs on the model of the user's session`);
  } else if (data.model !== info.model) errors.push(`${label}: model must be "${info.model}", found "${data.model}"`);
  if (info.color === null) {
    if (data.color) errors.push(`${label}: ${info.layer} must not set a color`);
  } else if (data.color !== info.color) {
    errors.push(`${label}: color must be "${info.color}", found "${data.color}"`);
  }
  const tools = splitTools(data.tools);
  const agentTool = tools.find((tool) => tool === 'Agent' || tool.startsWith('Agent('));
  if (info.layer === 'executor' || info.layer === 'support') {
    if (agentTool && info.layer === 'executor') errors.push(`${label}: executors must never have the Agent tool`);
  }
  if (info.layer === 'root' || info.layer === 'leader') {
    if (!agentTool) errors.push(`${label}: ${info.layer} must have the Agent tool`);
    if (info.layer === 'root' && !tools.includes('Skill')) errors.push(`${label}: root must have the Skill tool to load prompt-engineering on the main thread`);
    if (!splitTools(data.skills).includes('prompt-engineering')) errors.push(`${label}: ${info.layer} must preload the prompt-engineering skill`);
    if (!fs.existsSync(path.join(ROOT, 'skills', 'prompt-engineering', 'SKILL.md'))) errors.push('skills/prompt-engineering/SKILL.md is missing');
  }
  if (info.layer === 'root' && agentTool && agentTool !== 'Agent') {
    errors.push(`${label}: root must declare plain Agent; an Agent(...) allowlist on the main thread hides every executor from the leaders (enforce-graph limits root to flow.json root.children)`);
  }
  if (info.layer === 'leader') {
    for (const tool of tools) if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(tool)) errors.push(`${label}: leaders must not have ${tool}`);
  }
  if (info.layer === 'executor' && !data.tools) errors.push(`${label}: executors must declare minimal tools`);
  const present = headings(body);
  for (const section of SECTIONS[info.layer]) {
    if (!present.has(section.toLowerCase())) errors.push(`${label}: missing section "${section}"`);
  }
}

function checkCommitActors(root, flow, errors) {
  if (!fs.existsSync(path.join(root, 'skills', 'atomic-commits', 'SKILL.md'))) errors.push('skills/atomic-commits/SKILL.md is missing');
  const actors = flow.git?.commit_actors;
  if (!Array.isArray(actors) || !actors.length) {
    errors.push('flow.json git.commit_actors must list every agent that commits');
    return;
  }
  for (const name of actors) {
    const file = path.join(root, 'agents', `${name}.md`);
    if (!fs.existsSync(file)) {
      errors.push(`git.commit_actors: agents/${name}.md is missing`);
      continue;
    }
    const parsed = parseFrontmatter(readText(file));
    if (!splitTools(parsed?.data.skills).includes('atomic-commits')) errors.push(`${name}.md: commit actor must preload the atomic-commits skill`);
  }
}

function checkSkillUsers(root, flow, errors) {
  for (const [skill, users] of Object.entries(flow.skills || {})) {
    if (!fs.existsSync(path.join(root, 'skills', skill, 'SKILL.md'))) errors.push(`skills/${skill}/SKILL.md is missing`);
    for (const name of users) {
      const file = path.join(root, 'agents', `${name}.md`);
      if (!fs.existsSync(file)) {
        errors.push(`flow.json skills.${skill}: agents/${name}.md is missing`);
        continue;
      }
      const parsed = parseFrontmatter(readText(file));
      if (!splitTools(parsed?.data.skills).includes(skill)) errors.push(`${name}.md: must preload the ${skill} skill`);
    }
  }
}

function checkSettings(root, errors) {
  const file = path.join(root, '.claude', 'settings.json');
  if (!fs.existsSync(file)) {
    errors.push('.claude/settings.json is missing');
    return;
  }
  let settings;
  try {
    settings = JSON.parse(readText(file));
  } catch {
    errors.push('.claude/settings.json is not valid JSON');
    return;
  }
  if (settings.env?.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH !== '2') errors.push('settings.json: env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH must be "2"');
  if (settings.attribution?.commit !== '' || settings.attribution?.pr !== '') errors.push('settings.json: attribution.commit and attribution.pr must be empty strings');
  const hooks = settings.hooks || {};
  if (!Object.keys(hooks).length) errors.push('settings.json: hooks must wire the guards');
  checkHookCommands(root, '.claude/settings.json', Object.values(hooks).flatMap((groups) => groups.flatMap((group) => group.hooks || [])), errors);
}

function checkHookCommands(root, label, entries, errors) {
  for (const entry of entries) {
    const match = String(entry.command || '').match(/hooks\/adapters\/([\w-]+)\.mjs"?\s+([\w-]+)/);
    if (!match) {
      errors.push(`${label}: hook command must call hooks/adapters/<harness>.mjs <guard>: ${entry.command}`);
      continue;
    }
    if (!fs.existsSync(path.join(root, 'hooks', 'adapters', `${match[1]}.mjs`))) errors.push(`${label}: missing adapter ${match[1]}.mjs`);
    if (!fs.existsSync(path.join(root, 'hooks', 'core', `${match[2]}.mjs`))) errors.push(`${label}: missing guard ${match[2]}.mjs`);
  }
}

function checkImports(root, errors) {
  for (const [link, target] of [['.claude/agents', '../agents'], ['.claude/commands', '../commands'], ['.claude/skills', '../skills'], ['.agents/skills', '../skills']]) {
    let actual = null;
    try {
      actual = fs.readlinkSync(path.join(root, link));
    } catch {
      actual = null;
    }
    if (actual !== target) errors.push(`${link} must be a symlink to ${target}`);
  }
  for (const [file, harness] of [['.cursor/hooks.json', 'cursor'], ['.cursor/hooks.disabled.json', 'cursor'], ['.codex/hooks.json', 'codex'], ['.codex/hooks.disabled.json', 'codex']]) {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) continue;
    let config;
    try {
      config = JSON.parse(readText(full));
    } catch {
      errors.push(`${file} is not valid JSON`);
      continue;
    }
    const entries = Object.values(config.hooks || {}).flatMap((groups) => groups.flatMap((group) => (harness === 'codex' ? group.hooks || [] : [group])));
    checkHookCommands(root, file, entries, errors);
  }
}

function luminance(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

export function checkPanelPalette(flow, palette, errors) {
  const agents = [...Object.entries(flow.leaders).flatMap(([name, config]) => [name, ...config.executors]), ...Object.keys(flow.support || {})];
  for (const name of agents) if (!palette[name]) errors.push(`flow panel palette has no color for "${name}"`);
  for (const name of Object.keys(palette)) if (!agents.includes(name)) errors.push(`flow panel palette colors "${name}", which is not in flow.json`);
  const owners = new Map();
  for (const [name, value] of Object.entries(palette)) {
    const hex = String(value).toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) {
      errors.push(`flow panel palette: "${name}" must be a #rrggbb color`);
      continue;
    }
    if (owners.has(hex)) errors.push(`flow panel palette: "${name}" and "${owners.get(hex)}" share ${hex}`);
    owners.set(hex, name);
    const light = luminance(hex);
    if (light < 0.1 || light > 0.3) errors.push(`flow panel palette: "${name}" (${hex}) is not readable on both dark and light themes`);
  }
}

export function validate(root = ROOT) {
  const errors = [];
  const warnings = [];
  const flow = JSON.parse(readText(path.join(root, 'harness', 'flow.json')));
  const nodes = buildExpected(flow);
  if (nodes.size !== EXPECTED_AGENTS) errors.push(`flow.json defines ${nodes.size} agents, expected ${EXPECTED_AGENTS}`);
  const arrowsFile = path.join(root, 'docs', 'design', 'board.md');
  if (fs.existsSync(arrowsFile)) checkGraph(flow, readText(arrowsFile), nodes, errors);
  else errors.push('docs/design/board.md is missing');

  const agentsDir = path.join(root, 'agents');
  const files = fs.existsSync(agentsDir) ? fs.readdirSync(agentsDir).filter((f) => f.endsWith('.md')) : [];
  if (files.length !== EXPECTED_AGENTS) errors.push(`agents/ has ${files.length} files, expected ${EXPECTED_AGENTS}`);
  for (const file of files) {
    if (!nodes.has(file.slice(0, -3))) errors.push(`agents/${file} does not match any flow.json node`);
  }
  for (const [name, info] of nodes) {
    const file = path.join(agentsDir, `${name}.md`);
    if (!fs.existsSync(file)) errors.push(`agent file missing for flow node "${name}"`);
    else checkAgent(name, info, file, flow, errors);
  }
  checkCommitActors(root, flow, errors);
  checkSkillUsers(root, flow, errors);
  checkSettings(root, errors);
  checkImports(root, errors);
  checkPanelPalette(flow, PALETTE, errors);
  const flowDoc = path.join(root, 'docs', 'design', 'flow.md');
  if (!fs.existsSync(flowDoc) || fs.readFileSync(flowDoc, 'utf8') !== renderFlowDoc(flow)) errors.push('docs/design/flow.md is out of date; run node scripts/diagram.mjs');
  return { errors, warnings, agents: files.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { errors, agents } = validate();
  if (errors.length) {
    process.stderr.write(`validate-harness: ${errors.length} problem(s), ${agents} agent files found\n${errors.map((e) => `- ${e}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`validate-harness: ok (${agents} agents, ${EXPECTED_EDGES} edges)\n`);
}
