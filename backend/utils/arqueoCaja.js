const denominaciones = require('../../shared/denominacionesCaja.json');
function contarArqueo(detalle) {
  if (!detalle || typeof detalle !== 'object' || Array.isArray(detalle)) throw new Error('Detalle de arqueo no válido.');
  const claves = new Set(denominaciones.map(d => d.clave));
  if (Object.keys(detalle).some(c => !claves.has(c))) throw new Error('Denominación no válida.');
  let centavos = 0;
  const cantidades = {};
  for (const d of denominaciones) {
    const n = detalle[d.clave] ?? 0;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > 1000000) throw new Error('Las cantidades deben ser enteros entre cero y un millón.');
    cantidades[d.clave] = n; centavos += n * d.centavos;
  }
  return { cantidades, centavos, total: centavos / 100 };
}
function prepararArqueo({ detalle, esperado, observacion, usuarioId, ahora = new Date() }) {
  if (!Number.isSafeInteger(usuarioId) || usuarioId < 1) throw new Error('Usuario de cierre no válido.');
  if (!Number.isFinite(Number(esperado)) || !Number.isSafeInteger(Math.round(Number(esperado) * 100))) throw new Error('Efectivo esperado no válido.');
  const conteo = contarArqueo(detalle);
  const diferencia = conteo.centavos - Math.round(Number(esperado) * 100);
  const motivo = String(observacion || '').trim();
  if (diferencia && !motivo) throw new Error('Debe explicar cualquier diferencia de caja.');
  return { ...conteo, esperado: Math.round(Number(esperado) * 100) / 100, diferencia: diferencia / 100, observacion: motivo.slice(0, 2000), usuarioId, fecha: new Date(ahora).toISOString(), estado: diferencia ? 'CERRADA_DIFERENCIA' : 'CERRADA' };
}
function iniciarArqueo(datos) { return { version: 1, original: prepararArqueo(datos), revisiones: [] }; }
function registrarRecuento(arqueo, datos) {
  if (arqueo?.version !== 1 || !arqueo.original || !Array.isArray(arqueo.revisiones)) throw new Error('Arqueo original no válido.');
  if (!String(datos.observacion || '').trim()) throw new Error('El recuento necesita un motivo, aun si cuadra.');
  return { version: 1, original: structuredClone(arqueo.original), revisiones: [...structuredClone(arqueo.revisiones), prepararArqueo(datos)] };
}
module.exports = { denominaciones, contarArqueo, prepararArqueo, iniciarArqueo, registrarRecuento };
