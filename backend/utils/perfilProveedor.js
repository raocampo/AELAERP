const { avisoIdentificacion } = require('../../shared/identificacionAviso.mjs');
function normalizarPerfil(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Error('Ficha tributaria no válida.');
  const permitidas = new Set(['regimen', 'agenteRetencion', 'conceptoHabitual', 'creditoDias']);
  if (Object.keys(valor).some(k => !permitidas.has(k))) throw new Error('La ficha contiene campos no admitidos.');
  if (['regimen', 'conceptoHabitual'].some(k => valor[k] != null && typeof valor[k] !== 'string')) throw new Error('Régimen y concepto deben ser texto.');
  const regimen = String(valor.regimen || '').trim(), conceptoHabitual = String(valor.conceptoHabitual || '').trim();
  const agenteRetencion = valor.agenteRetencion ?? 'POR_CONFIRMAR';
  if (valor.creditoDias != null && valor.creditoDias !== '' && typeof valor.creditoDias !== 'number' && !(typeof valor.creditoDias === 'string' && /^\d+$/.test(valor.creditoDias))) throw new Error('Plazo de crédito no válido.');
  const creditoDias = valor.creditoDias == null || valor.creditoDias === '' ? null : Number(valor.creditoDias);
  if (regimen.length > 100 || conceptoHabitual.length > 300 || !['SI', 'NO', 'POR_CONFIRMAR'].includes(agenteRetencion)) throw new Error('Revise régimen, agente y concepto de la ficha.');
  if (creditoDias !== null && (!Number.isSafeInteger(creditoDias) || creditoDias < 0 || creditoDias > 3650)) throw new Error('El plazo de crédito debe ser un entero entre cero y 3650 días.');
  return { regimen, agenteRetencion, conceptoHabitual, creditoDias };
}
module.exports = { normalizarPerfil, avisoIdentificacion };
