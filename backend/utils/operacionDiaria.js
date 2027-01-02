const { normalizarPlan } = require('./planes');
const { diaCalendarioEC } = require('./fechas');
function permiteOperacionDiaria(empresa) {
  const plan = normalizarPlan(empresa?.plan);
  return ['medium', 'pro'].includes(plan) || (plan === 'lite' && Array.isArray(empresa.modulosContratados) && empresa.modulosContratados.length > 0);
}
function exigirOperacionDiaria(req, res, next) {
  if (!permiteOperacionDiaria(req.empresa)) return res.status(403).json({ success: false, mensaje: 'Esta función requiere un plan con operación avanzada y el módulo correspondiente.' });
  next();
}
function fechaCivil(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(valor)) throw new Error('Fecha no válida.');
  const fecha = new Date(`${valor}T00:00:00.000Z`);
  if (!Number.isFinite(fecha.getTime()) || fecha.toISOString().slice(0, 10) !== valor) throw new Error('Fecha no válida.');
  return fecha;
}
function rangoCivil({ desde, hasta } = {}, { mesActual = false } = {}) {
  const hoy = diaCalendarioEC();
  const inicio = desde || (mesActual ? `${hoy.slice(0, 7)}-01` : null);
  const fin = hasta || (mesActual ? hoy : null);
  const gte = inicio ? fechaCivil(inicio) : null;
  const limite = fin ? fechaCivil(fin) : null;
  if (gte && limite && gte > limite) throw new Error('La fecha inicial supera la final.');
  return { ...(gte ? { gte } : {}), ...(limite ? { lt: new Date(limite.getTime() + 86400000) } : {}) };
}
module.exports = { permiteOperacionDiaria, exigirOperacionDiaria, fechaCivil, rangoCivil };
