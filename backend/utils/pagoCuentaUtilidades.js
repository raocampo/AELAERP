// ====================================
// PAGO A CUENTA SOBRE UTILIDADES NO DISTRIBUIDAS (Art. 39.2.1 LRTI)
// backend/utils/pagoCuentaUtilidades.js
//
// Base legal: Art. 39.2.1 LRTI, agregado por la Ley publicada en el R.O.
// Suplemento 112 (28-ago-2025); forma y plazos en la Res.
// NAC-DGERCGC26-00000026. Texto oficial (LRTI codificada del SRI, leída el
// 2026-12-03): las sociedades residentes y establecimientos permanentes que
// al 31 de julio no distribuyan las utilidades acumuladas de ejercicios
// anteriores pagan "un porcentaje de dicho saldo" según la tabla, y "en todos
// los casos se aplicará una única tarifa sobre el 100% de las utilidades no
// distribuidas, según el rango de la tabla, sin restar de la base del cálculo
// el monto establecido en el primer tramo".
//
// La tabla está en la pág. 50 del R.O. Suplemento 112 (no transcrita en la
// LRTI codificada); los tramos de abajo provienen de guías tributarias que
// coinciden entre sí (0% hasta USD 100.000, 0,75% a 2,50%). Es un documento
// de apoyo: el contador debe verificarlo antes de declarar.
//
// Pago: agosto (código 1077, una cuota) o agosto-octubre (código 1078, tres
// cuotas iguales), según el noveno dígito del RUC. Exceptuados: fondos y
// fideicomisos de inversión y la parte estatal de empresas de economía mixta.
// ====================================

const prisma = require('../config/prisma');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

const TABLA_ART_39_2_1 = [
  { desde: 0, hasta: 100000, tarifa: 0 },
  { desde: 100000, hasta: 1000000, tarifa: 0.0075 },
  { desde: 1000000, hasta: 10000000, tarifa: 0.0125 },
  { desde: 10000000, hasta: 100000000, tarifa: 0.0175 },
  { desde: 100000000, hasta: 500000000, tarifa: 0.0225 },
  { desde: 500000000, hasta: Infinity, tarifa: 0.025 },
];

// Cuentas de resultados acumulados y del ejercicio por plan de cuentas.
// Las de pérdida tienen saldo deudor y restan solas al sumar haber − debe.
const CUENTAS_UTILIDADES = {
  base: ['3.1.03.001', '3.1.03.002'],
  supercias: ['30601', '30602', '30701', '30702'],
};

// Tercer dígito del RUC: 9 = sociedad privada, 6 = sector público; menor a 6
// = persona natural (no obligada a este pago).
function esSociedad(ruc) {
  const tercero = Number(String(ruc || '').charAt(2));
  return tercero === 9 || tercero === 6;
}

function tramoPara(base) {
  return TABLA_ART_39_2_1.find((t) => base > t.desde && base <= t.hasta) || TABLA_ART_39_2_1[0];
}

/**
 * Base = saldo de utilidades no distribuidas al 31 de julio − dividendos
 * distribuidos − utilidades capitalizadas − monto impedido de distribuir
 * (solo financieras/seguros, por disposición del ente de control).
 */
function calcularPagoCuentaUtilidades({
  saldoUtilidades = 0, dividendosDistribuidos = 0, utilidadesCapitalizadas = 0, montoRestringido = 0,
}) {
  const base = round2(Math.max(0,
    Number(saldoUtilidades) - Number(dividendosDistribuidos) - Number(utilidadesCapitalizadas) - Number(montoRestringido)));
  const tramo = tramoPara(base);
  const valor = round2(base * tramo.tarifa);
  const cuota = round2(valor / 3);
  return {
    base,
    tramo: { desde: tramo.desde, hasta: Number.isFinite(tramo.hasta) ? tramo.hasta : null, tarifa: tramo.tarifa },
    tarifaPorcentaje: round2(tramo.tarifa * 100),
    valor,
    // Tres cuotas iguales; la última absorbe el centavo de redondeo.
    cuotas: valor > 0 ? [cuota, cuota, round2(valor - cuota * 2)] : [],
  };
}

async function saldoCuentasAl(db, empresaId, codigos, fechaCorte) {
  const cuentas = await db.plan_cuentas.findMany({
    where: { empresaId, codigo: { in: codigos } },
    select: { id: true, codigo: true, nombre: true },
  });
  if (!cuentas.length) return { cuentas: [], total: 0 };
  const grupos = await db.asientos_contables_detalle.groupBy({
    by: ['cuentaId'],
    where: { cuentaId: { in: cuentas.map((c) => c.id) }, asiento: { empresaId, fecha: { lte: fechaCorte } } },
    _sum: { debe: true, haber: true },
  });
  const saldos = new Map(grupos.map((g) => [g.cuentaId, round2(Number(g._sum.haber || 0) - Number(g._sum.debe || 0))]));
  const detalle = cuentas
    .map((c) => ({ ...c, saldo: saldos.get(c.id) || 0 }))
    .sort((a, b) => a.codigo.localeCompare(b.codigo));
  return { cuentas: detalle, total: round2(detalle.reduce((s, c) => s + c.saldo, 0)) };
}

/**
 * Datos sugeridos desde la contabilidad para el año `anio` (corte 31 de julio).
 */
async function sugerirPagoCuentaUtilidades({ db = prisma, empresaId, anio, ruc }) {
  const fechaCorte = new Date(Date.UTC(anio, 6, 31, 23, 59, 59));
  const supercias = await db.plan_cuentas.findFirst({ where: { empresaId, codigo: '306' }, select: { id: true } });
  const plan = supercias ? 'supercias' : 'base';
  const { cuentas, total } = await saldoCuentasAl(db, empresaId, CUENTAS_UTILIDADES[plan], fechaCorte);
  return {
    anio,
    fechaCorte: `${anio}-07-31`,
    aplicable: esSociedad(ruc),
    motivoNoAplica: esSociedad(ruc) ? null : 'Solo aplica a sociedades y establecimientos permanentes; el RUC corresponde a una persona natural.',
    plan,
    cuentas,
    saldoSugerido: Math.max(0, total),
  };
}

module.exports = {
  TABLA_ART_39_2_1,
  CUENTAS_UTILIDADES,
  esSociedad,
  tramoPara,
  calcularPagoCuentaUtilidades,
  sugerirPagoCuentaUtilidades,
};
