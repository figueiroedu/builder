import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { clip } from './findings.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const SCHEMA = {
  type: 'object',
  required: ['answers'],
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        required: ['question', 'answer', 'grounded'],
        properties: { question: { type: 'string' }, answer: { type: 'string' }, grounded: { type: 'boolean' } },
      },
    },
  },
};

export function fallbackAnswer(q) {
  const options = q.options || [];
  const pick = options.find((o) => /recommended/i.test(o.label)) || options[0];
  return pick ? pick.label : 'Decide using your own suggestion.';
}

export function toUpdatedInput(input, answers) {
  const map = {};
  for (const q of input.questions || []) {
    const a = answers.find((x) => x.question === q.question);
    map[q.question] = a ? a.answer : fallbackAnswer(q);
  }
  return { ...input, answers: map };
}

export async function simulateAnswers(caseData, questions, judgeFn) {
  const system = fs.readFileSync(path.join(here, '..', 'prompts', 'simulated-user.md'), 'utf8');
  const payload = {
    task: caseData.prompt,
    recorded: caseData.answers.map((a) => ({ kind: a.kind, stage: a.stage, text: clip(a.text, 4000) })),
    questions: questions.map((q) => ({ question: q.question, multiSelect: Boolean(q.multiSelect), options: (q.options || []).map((o) => o.label) })),
  };
  try {
    const { output, cost_usd } = await judgeFn({ system, prompt: JSON.stringify(payload), schema: SCHEMA, model: 'sonnet' });
    return { answers: output.answers, cost_usd };
  } catch {
    return { answers: questions.map((q) => ({ question: q.question, answer: fallbackAnswer(q), grounded: false })), cost_usd: 0 };
  }
}
