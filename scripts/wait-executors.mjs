import { loadFlow, openChildren } from '../hooks/core/lib.mjs';

const POLL_MS = 2000;
const LIMIT_MS = 9 * 60 * 1000;

const [task, leader, agentId] = process.argv.slice(2);
const executors = loadFlow().leaders[leader]?.executors;
if (!task || !executors || !agentId) {
  console.error('usage: node scripts/wait-executors.mjs <task> <leader> <leader agent id>');
  process.exit(2);
}

const awaited = new Set(openChildren(task, executors, agentId).keys());
const running = () => [...openChildren(task, executors, agentId)].filter(([id]) => awaited.has(id)).map(([, name]) => name);
const deadline = Date.now() + LIMIT_MS;

while (running().length && Date.now() < deadline) {
  await new Promise((resolve) => setTimeout(resolve, POLL_MS));
}

const left = running();
console.log(left.length ? `Still running: ${left.join(', ')}. Run this command again.` : 'Every Executor ended.');
