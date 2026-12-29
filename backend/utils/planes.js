function normalizarPlan(value) {
  const plan = String(value ?? '').trim().toLowerCase();
  if (plan === 'full') return 'pro';
  return ['lite', 'medium', 'pro'].includes(plan) ? plan : null;
}
module.exports = { normalizarPlan };
