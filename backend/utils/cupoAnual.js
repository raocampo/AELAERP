// Cupo anual de comprobantes. Solo lo tiene el plan Lite: 100 al año, sumando
// facturas y notas de venta. Los demás planes (Medium, Pro y los comerciales
// con módulos contratados: Esencial, Negocio, Completo) no tienen límite.
const { normalizarPlan } = require('./planes');

const CUPO_LITE = 100;

function cupoDe(empresa) {
  const plan = normalizarPlan(empresa?.plan ?? process.env.AELA_EDITION ?? 'pro');
  const conModulos = Array.isArray(empresa?.modulosContratados) && empresa.modulosContratados.length > 0;
  if (plan !== 'lite' || conModulos) return null;
  const valor = Number(empresa?.factAnualesMax ?? CUPO_LITE);
  if (!Number.isSafeInteger(valor) || valor < 0) throw new Error('Cupo anual inválido');
  return valor;
}

/** Devuelve { limite, usadas }, o null si la empresa no tiene cupo. */
async function consultarCupo(db, empresa) {
  const limite = cupoDe(empresa);
  if (limite === null) return null;
  const anio = new Date().getFullYear();
  const where = {
    empresaId: empresa.id,
    anulada: false,
    fechaEmision: { gte: new Date(anio, 0, 1), lt: new Date(anio + 1, 0, 1) },
  };
  // Las facturas históricas importadas no se emitieron aquí: no consumen cupo.
  const [facturas, notas] = await Promise.all([
    db.facturas.count({ where: { ...where, estadoSri: { not: 'HISTORICO' } } }),
    db.notas_venta.count({ where }),
  ]);
  return { limite, usadas: facturas + notas };
}

const mensajeCupo = (limite) => `Límite anual alcanzado: ${limite} comprobantes/año (facturas y notas de venta) en su plan Lite. Actualice su plan para continuar.`;

module.exports = { CUPO_LITE, cupoDe, consultarCupo, mensajeCupo };
