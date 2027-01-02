function normalizarPlan(value) {
  const plan = String(value ?? '').trim().toLowerCase();
  if (plan === 'full') return 'pro';
  return ['lite', 'medium', 'pro'].includes(plan) ? plan : null;
}
// El plan lo cambia la administración de AELA. Con PLAN_EDITABLE_POR_EMPRESA=1
// se vuelve a aceptar desde las pantallas de la empresa.
const planEditablePorEmpresa = () => process.env.PLAN_EDITABLE_POR_EMPRESA === '1';

module.exports = { normalizarPlan, planEditablePorEmpresa };
