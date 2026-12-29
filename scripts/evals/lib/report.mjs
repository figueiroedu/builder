const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export const NOISE_FLOOR = 5;

export function profileStats(cases) {
  const byProfile = {};
  const noise = [];
  const sliced = {};
  for (const c of cases.filter((x) => !x.split)) {
    const per = {};
    for (const g of c.grades.filter((x) => x.kind === 'candidate')) {
      if (g.sliced) sliced[g.profile] = (sliced[g.profile] || 0) + 1;
      else (per[g.profile] ??= []).push(g);
    }
    const full = per.full || [];
    if (full.length >= 2) noise.push(Math.max(...full.map((g) => g.score)) - Math.min(...full.map((g) => g.score)));
    const fullMean = mean(full.map((g) => g.score));
    for (const [profile, gs] of Object.entries(per)) {
      const s = (byProfile[profile] ??= { cases: 0, scores: [], wall: [], cost: [], questions: [], deltas: [] });
      s.cases += 1;
      s.scores.push(mean(gs.map((g) => g.score)));
      s.wall.push(mean(gs.map((g) => g.deterministic.wall_min || 0)));
      s.cost.push(mean(gs.map((g) => g.deterministic.cost_usd || 0)));
      s.questions.push(mean(gs.map((g) => g.deterministic.questions)));
      if (profile !== 'full' && fullMean !== null) s.deltas.push(mean(gs.map((g) => g.score)) - fullMean);
    }
  }
  const out = {};
  for (const [p, s] of Object.entries(byProfile)) {
    out[p] = { sliced: sliced[p] || 0, cases: s.cases, score: mean(s.scores), wall_min: mean(s.wall), cost_usd: mean(s.cost), questions: mean(s.questions), delta: mean(s.deltas) };
  }
  return { profiles: out, noise: Math.max(NOISE_FLOOR, mean(noise) ?? NOISE_FLOOR), noise_measured: noise.length > 0 };
}

export function duplicateTargets(rounds) {
  const tally = {};
  for (const r of rounds) {
    for (const p of r.points) {
      if (!p.duplicate_of) continue;
      const t = (tally[p.owner] ??= {});
      t[p.duplicate_of] = (t[p.duplicate_of] || 0) + 1;
    }
  }
  return Object.fromEntries(Object.entries(tally).map(([k, t]) => [k, Object.entries(t).sort((a, b) => b[1] - a[1])[0][0]]));
}

export function verdict({ delta = null, noise = NOISE_FLOOR, findings = null, mergeInto = null }) {
  if (delta !== null) {
    if (delta < -noise) return { verdict: 'keep', why: `the plan scores ${(-delta).toFixed(1)} points lower without it (noise ${noise.toFixed(1)})` };
    if (delta > noise) return { verdict: 'cut', why: `the plan scores ${delta.toFixed(1)} points higher without it` };
    const useful = findings && findings.points ? findings.useful / findings.points : null;
    if (useful !== null && useful >= 0.5) return { verdict: 'make on demand', why: `no measurable change without it, but ${Math.round(useful * 100)}% of its points are useful` };
    return { verdict: 'cut', why: `no measurable change without it (${delta.toFixed(1)} points, noise ${noise.toFixed(1)})` };
  }
  if (!findings) return { verdict: 'no data', why: 'not judged and not ablated' };
  const useful = findings.points ? findings.useful / findings.points : 0;
  const unique = findings.points ? findings.unique / findings.points : 1;
  if (findings.points >= 5 && unique < 0.5 && mergeInto) return { verdict: `merge into ${mergeInto}`, why: `${Math.round((1 - unique) * 100)}% of its points repeat ${mergeInto}`, pending: 'ablation' };
  if (findings.wording_only_rounds > 0) return { verdict: 'cut candidate', why: `alone rejected ${findings.wording_only_rounds} round(s) on wording`, pending: 'ablation' };
  if (findings.points >= 5 && useful < 0.25) return { verdict: 'cut candidate', why: `${Math.round(useful * 100)}% of its points are useful`, pending: 'ablation' };
  if (findings.rounds_present && !findings.points) return { verdict: 'cut candidate', why: 'ran without contributing anything distinct', pending: 'ablation' };
  return { verdict: 'keep', why: `${Math.round(useful * 100)}% of its ${findings.points} points are useful`, pending: 'ablation' };
}
