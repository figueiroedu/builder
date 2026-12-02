import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join('docs', 'design', 'flow.md');
const ACRONYMS = { adrs: 'ADRs', us: 'US', pr: 'PR' };
const HEX = {
  cyan: '#0c8599',
  pink: '#c2255c',
  green: '#2f9e44',
  red: '#e03131',
  orange: '#f08c00',
  blue: '#6741d9',
  purple: '#9c36b5'
};

function label(name) {
  const words = name.split('-').map((w) => ACRONYMS[w] || w);
  words[0] = words[0][0].toUpperCase() + words[0].slice(1);
  return words.join(' ');
}

function id(name) {
  return name.replace(/-/g, '_');
}

function arrow(kind, text) {
  if (kind === 'return') return text ? `-. "${text}" .->` : '-. return .->';
  if (kind === 'optional') return text ? `-. "${text}" .->` : '-. on demand .->';
  return text ? `-->|"${text}"|` : '-->';
}

function overview(flow) {
  const leaders = flow.pipeline;
  const lines = ['flowchart LR', `  user(["User"])`, `  root(["Root<br/>${flow.root.model === 'session' ? 'session model' : flow.root.model}"])`, '  subgraph pipeline["Pipeline"]', '    direction LR'];
  for (const name of leaders) lines.push(`    ${id(name)}["${label(name)}<br/>${flow.leaders[name].model}"]`);
  lines.push('  end');
  for (const [name, info] of Object.entries(flow.support || {})) lines.push(`  ${id(name)}["${label(name)}<br/>${info.model}"]`);
  lines.push('  user <--> root', '  root ==>|"dispatches every stage"| pipeline');
  for (const edge of flow.edges) {
    const inPipeline = leaders.includes(edge.from) && leaders.includes(edge.to);
    const fromRoot = edge.from === 'root';
    if (!inPipeline && !fromRoot) continue;
    const gate = edge.kind === 'forward' && edge.from === flow.user_gate_after ? 'user approves the plan' : '';
    const text = fromRoot && edge.kind === 'optional' ? 'end of every task' : gate;
    lines.push(`  ${id(edge.from)} ${arrow(edge.kind, text)} ${id(edge.to)}`);
  }
  lines.push('  classDef root fill:#1e1e1e,color:#fff,stroke:#1e1e1e', '  classDef support fill:#fff9db,stroke:#f08c00', '  class root root');
  for (const name of Object.keys(flow.support || {})) lines.push(`  class ${id(name)} support`);
  for (const name of leaders) lines.push(`  style ${id(name)} stroke:${HEX[flow.leaders[name].color] || '#1e1e1e'},stroke-width:2px`);
  return lines.join('\n');
}

function stage(flow, leader) {
  const info = flow.leaders[leader];
  const members = new Set([leader, ...info.executors, ...(info.on_demand || [])]);
  const lines = ['flowchart TD', `  ${id(leader)}(["${label(leader)}<br/>${info.model}"])`];
  for (const name of new Set([...info.executors, ...(info.on_demand || [])])) lines.push(`  ${id(name)}["${label(name)}"]`);
  for (const edge of flow.edges) {
    if (!members.has(edge.from) || !members.has(edge.to)) continue;
    lines.push(`  ${id(edge.from)} ${arrow(edge.kind)} ${id(edge.to)}`);
  }
  const color = HEX[info.color] || '#1e1e1e';
  lines.push(`  style ${id(leader)} fill:${color},color:#fff,stroke:${color}`);
  return lines.join('\n');
}

function steps(info) {
  const seen = new Set();
  const named = (name) => {
    const text = seen.has(name) ? `${label(name)} (pre-check)` : label(name);
    seen.add(name);
    return text;
  };
  const parts = (info.steps || []).map((group) => group.map(named).join(' + '));
  return parts.length ? parts.join(' → ') : info.executors.map(label).join(', ');
}

function agentMap(flow) {
  const leaders = flow.pipeline;
  const lines = ['flowchart TB', '  user(["You"])', '  root(["Root<br/>talks to you and drives the flow"])', '  user <--> root'];
  leaders.forEach((name, i) => {
    const info = flow.leaders[name];
    const members = new Set([name, ...info.executors, ...(info.on_demand || [])]);
    lines.push(`  subgraph ${id(name)}_stage["${i + 1}. ${label(name)}"]`, '    direction TB');
    lines.push(`    ${id(name)}(["${label(name)}"])`);
    for (const executor of new Set([...info.executors, ...(info.on_demand || [])])) lines.push(`    ${id(executor)}["${label(executor)}"]`);
    for (const edge of flow.edges) {
      if (members.has(edge.from) && members.has(edge.to)) lines.push(`    ${id(edge.from)} ${arrow(edge.kind)} ${id(edge.to)}`);
    }
    lines.push('  end');
  });
  lines.push(`  root ==> ${id(leaders[0])}`);
  for (let i = 1; i < leaders.length; i += 1) {
    const gate = leaders[i - 1] === flow.user_gate_after ? 'you approve the plan' : '';
    lines.push(`  ${id(leaders[i - 1])}_stage ${arrow('forward', gate)} ${id(leaders[i])}_stage`);
  }
  for (const edge of flow.edges) {
    if (edge.kind === 'return' && leaders.includes(edge.from) && leaders.includes(edge.to)) lines.push(`  ${id(edge.from)} ${arrow('return', 'return via Root')} ${id(edge.to)}`);
  }
  for (const name of Object.keys(flow.support || {})) {
    lines.push(`  ${id(name)}["${label(name)}<br/>proposes improvements as PRs"]`, `  root ${arrow('optional', 'end of every task')} ${id(name)}`);
  }
  lines.push('  style root fill:#1e1e1e,color:#fff,stroke:#1e1e1e');
  for (const name of leaders) {
    const color = HEX[flow.leaders[name].color] || '#1e1e1e';
    lines.push(`  style ${id(name)} fill:${color},color:#fff,stroke:${color}`, `  style ${id(name)}_stage stroke:${color},stroke-width:2px`);
  }
  return lines.join('\n');
}

function orderTable(flow) {
  const rows = ['| Stage | Executors, in order (`+` = in parallel) | Returns to |', '|-------|------------------------------------------|------------|'];
  flow.pipeline.forEach((name, i) => {
    const info = flow.leaders[name];
    let order = steps(info);
    if (info.on_demand?.length) order += `; on demand: ${info.on_demand.map(label).join(', ')}`;
    if (info.per_repo) order += ' (one Engineer per repository)';
    const returns = (info.returns_to || []).map(label).join(', ') || '—';
    rows.push(`| ${i + 1}. ${label(name)} | ${order} | ${returns} |`);
  });
  return rows.join('\n');
}

const README_START = '<!-- agent-flow:start -->';
const README_END = '<!-- agent-flow:end -->';

export function renderReadme(flow, text) {
  const start = text.indexOf(README_START);
  const end = text.indexOf(README_END);
  if (start === -1 || end === -1 || end < start) return null;
  const block = `${README_START}\n\n\`\`\`mermaid\n${agentMap(flow)}\n\`\`\`\n\n${orderTable(flow)}\n\nSolid arrows move the flow forward. Dashed arrows are returns, the Gap analyzer's pre-check loop, or calls that only happen on demand. The Engineer stage runs once per repository involved, and every other stage covers every repository.\n\n${README_END}`;
  return text.slice(0, start) + block + text.slice(end + README_END.length);
}

export function renderFlowDoc(flow) {
  const out = [
    '# Builder flow',
    '',
    `Generated by \`node scripts/diagram.mjs\` from \`harness/flow.json\`. Do not edit by hand. The board in \`docs/design/board.md\` is the source the graph is validated against.`,
    '',
    'Solid arrows move the flow forward. Dashed arrows are returns, or calls that only happen on demand.',
    '',
    '## Overview',
    '',
    '```mermaid',
    overview(flow),
    '```',
    ''
  ];
  for (const leader of flow.pipeline) {
    const info = flow.leaders[leader];
    out.push(`## ${label(leader)}`, '', `Executors, in order (\`+\` runs in parallel): ${steps(info)}.`);
    if (info.on_demand?.length) out.push(`On demand: ${info.on_demand.map(label).join(', ')}.`);
    if (info.returns_to?.length) out.push(`Returns to: ${info.returns_to.map(label).join(', ')} (through Root).`);
    out.push('', '```mermaid', stage(flow, leader), '```', '');
  }
  return out.join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const flow = JSON.parse(fs.readFileSync(path.join(ROOT, 'harness', 'flow.json'), 'utf8'));
  const targets = [[OUT, () => renderFlowDoc(flow)], ['README.md', (current) => renderReadme(flow, current)]];
  const check = process.argv.includes('--check');
  let stale = false;
  for (const [rel, render] of targets) {
    const file = path.join(ROOT, rel);
    const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const content = render(current);
    if (content === null) {
      process.stderr.write(`${rel} has no agent-flow markers\n`);
      stale = true;
      continue;
    }
    if (check) {
      if (current !== content) {
        process.stderr.write(`${rel} is out of date; run node scripts/diagram.mjs\n`);
        stale = true;
      }
    } else if (current !== content) {
      fs.writeFileSync(file, content);
      process.stdout.write(`diagram: wrote ${rel}\n`);
    }
  }
  if (stale) process.exit(1);
  if (check) process.stdout.write('diagrams are up to date\n');
}
