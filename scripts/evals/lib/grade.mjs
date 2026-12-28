export function headings(markdown, level = 2) {
  const mark = `${'#'.repeat(level)} `;
  return markdown
    .split('\n')
    .filter((l) => l.startsWith(mark))
    .map((l) => l.slice(mark.length).trim().toLowerCase());
}

export function sectionCoverage(template, plan) {
  const wanted = headings(template);
  if (!wanted.length) return 1;
  const have = new Set(headings(plan));
  return wanted.filter((h) => have.has(h)).length / wanted.length;
}

export function countCriteria(plan) {
  return (plan.match(/^###\s+AC\d+/gm) || []).length;
}

const ratio = (part, total) => (total > 0 ? Math.min(1, part / total) : 1);

const MAX_PENALTY = 20;

export const slicedRuns = (names) => names.some((n) => /\.\d{2}-/.test(n));

export function composite(j) {
  const score =
    40 * ratio(j.criteria.covered, j.criteria.reference_total) +
    20 * ratio(j.decisions.respected, j.decisions.total) +
    15 * ratio(j.escapes.prevented, j.escapes.total) +
    25 * ((Math.min(5, Math.max(1, j.executable)) - 1) / 4) -
    Math.min(MAX_PENALTY, 2 * ((j.invented_scope || 0) + (j.wrong_constraints || 0)));
  return Math.round(Math.max(0, Math.min(100, score)) * 10) / 10;
}

export function deterministic(result, plan, template) {
  const gates = result?.metrics?.gates || {};
  const stage = (name) => ({ rounds: gates[name]?.rounds_max ?? Math.max(0, ...(gates[name]?.rounds || [])), rejected: gates[name]?.rejected || 0 });
  const tokens = Object.values(result?.usage_by_agent || {}).reduce((n, u) => n + u.input + u.cache_write + u.output, 0);
  return {
    status: result?.status ?? null,
    wall_min: result ? Math.round(result.wall_ms / 600) / 100 : null,
    cost_usd: result?.cost_usd ?? null,
    tokens_uncached: tokens,
    questions: result?.questions?.length ?? 0,
    questions_ungrounded: result?.questions?.filter((q) => !q.grounded).length ?? 0,
    plan_chars: plan.length,
    criteria: countCriteria(plan),
    template_sections: Math.round(sectionCoverage(template, plan) * 100) / 100,
    task_splitter: stage('task-splitter'),
    feature_refiner: stage('feature-refiner'),
    plan_analyzer: stage('plan-analyzer'),
  };
}
