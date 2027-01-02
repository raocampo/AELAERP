// Decide si el servidor puede arrancar tras preparar la base (scripts/arranque.js).
const activo = (valor) => String(valor || '').trim().toLowerCase() === 'on';

function decidirArranque({ migracion = [], ajustes = [] }, env = {}) {
  const hayFallos = migracion.length > 0 || ajustes.length > 0;
  const detener = (migracion.length > 0 && !activo(env.ARRANQUE_TOLERAR_ERRORES))
    || (ajustes.length > 0 && activo(env.ARRANQUE_ESTRICTO));
  return { arrancar: !detener, avisar: !detener && hayFallos };
}

function resumirFallos({ migracion = [], ajustes = [] }) {
  return [
    ...migracion.map((m) => `Falló la migración de la ${m}.`),
    ...ajustes.map((a) => `Ajustes de esquema en ${a.base}: ${a.errores} error(es). ${a.detalle.join(' | ')}`),
  ].join('\n').slice(0, 1500);
}

module.exports = { decidirArranque, resumirFallos };
