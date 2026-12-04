// ====================================
// Activos Fijos — cálculo de depreciación y asientos
// backend/utils/activosFijos.js
//
// Método: línea recta mensual. Base depreciable = costo − valor residual;
// la cuota del mes k (1..vidaUtilMeses) es la diferencia entre la base
// prorrateada a k y a k−1 meses, redondeadas a centavos, para que la suma
// cierre exacta en la base depreciable en el último mes.
//
// Las fechas "solo fecha" (adquisición, inicio de depreciación, baja) se
// guardan como medianoche UTC, igual que fechaEmision en el resto del
// sistema, así que los períodos AAAA-MM se leen en UTC.
//
// Secuencia: cada activo se deprecia mes a mes sin saltos. El período a
// generar debe ser el siguiente del activo (el mes posterior a su última
// depreciación vigente, o el mes de inicio); si quedó un mes anterior sin
// generar, se informa como PENDIENTE_ANTERIOR y no se deprecia.
// ====================================

const prisma = require('../config/prisma');
const { crearAsientoContable } = require('./contabilidad');
const { CAMPOS_FICHA_PREDETERMINADOS } = require('./camposFichaActivos');

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v) => Number(v) || 0;

const ESTADOS_VIGENTES = ['ACTIVO', 'DEPRECIADO'];
const ORIGENES_ALTA = ['ADQUISICION', 'COMPRA_REGISTRADA', 'SALDO_INICIAL'];

// ─── Períodos ────────────────────────────────────────────────────────

const RE_PERIODO = /^(\d{4})-(0[1-9]|1[0-2])$/;

function esPeriodoValido(periodo) {
  return RE_PERIODO.test(String(periodo || ''));
}

function periodoDeFecha(fecha) {
  const d = new Date(fecha);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function siguientePeriodo(periodo) {
  const [a, m] = periodo.split('-').map(Number);
  return m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`;
}

function anteriorPeriodo(periodo) {
  const [a, m] = periodo.split('-').map(Number);
  return m === 1 ? `${a - 1}-12` : `${a}-${String(m - 1).padStart(2, '0')}`;
}

// Último día del mes, medianoche UTC (fecha del asiento de depreciación).
function fechaFinPeriodo(periodo) {
  const [a, m] = periodo.split('-').map(Number);
  return new Date(Date.UTC(a, m, 0));
}

// "YYYY-MM-DD" o Date → medianoche UTC de ese día.
function fechaSoloDia(valor) {
  if (!valor) return null;
  if (typeof valor === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valor)) {
    return new Date(`${valor}T00:00:00.000Z`);
  }
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return null;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

// ─── Cálculo ─────────────────────────────────────────────────────────

function vidaUtilMesesDesdeAnios(anios) {
  return Math.max(0, Math.round(num(anios) * 12));
}

function baseDepreciable(activo) {
  return round2(num(activo.costoAdquisicion) - num(activo.valorResidual));
}

function depreciacionesVigentes(depreciaciones = []) {
  return depreciaciones
    .filter((d) => !d.anulada)
    .sort((a, b) => (a.periodo < b.periodo ? -1 : a.periodo > b.periodo ? 1 : 0));
}

function acumuladaActual(activo, depreciaciones = []) {
  return round2(depreciacionesVigentes(depreciaciones)
    .reduce((s, d) => s + num(d.valor), num(activo.depreciacionAcumuladaInicial)));
}

const TIPOS_AJUSTE = ['MEJORA', 'REVALUACION', 'DETERIORO', 'REVERSION_DETERIORO'];

function ajustesVigentes(ajustes = []) {
  return ajustes
    .filter((a) => !a.anulado)
    .sort((a, b) => (a.periodo < b.periodo ? -1 : a.periodo > b.periodo ? 1 : (a.id || 0) - (b.id || 0)));
}

/**
 * Valores del activo con sus ajustes:
 *   costoTotal      = costo + mejoras ± revaluaciones (saldo de la cuenta del activo)
 *   costoTributario = costo + mejoras (la revaluación no es costo deducible)
 *   deterioro       = deterioros − reversiones (saldo del deterioro acumulado)
 *   valorLibros     = costoTotal − depreciación acumulada − deterioro
 */
function resumenValor(activo, depreciaciones = [], ajustes = []) {
  const suma = (tipo) => ajustesVigentes(ajustes).filter((a) => a.tipo === tipo).reduce((s, a) => s + num(a.valor), 0);
  const mejoras = round2(suma('MEJORA'));
  const revaluacion = round2(suma('REVALUACION'));
  const deterioro = round2(suma('DETERIORO') - suma('REVERSION_DETERIORO'));
  const costoTotal = round2(num(activo.costoAdquisicion) + mejoras + revaluacion);
  const acumulada = acumuladaActual(activo, depreciaciones);
  return {
    mejoras,
    revaluacion,
    deterioro,
    costoTotal,
    costoTributario: round2(num(activo.costoAdquisicion) + mejoras),
    acumulada,
    valorLibros: round2(costoTotal - acumulada - deterioro),
  };
}

/**
 * Superávit por revaluación del activo que sigue en patrimonio: revaluaciones
 * al alza menos las disminuciones cargadas al mismo superávit (las cargadas a
 * otra cuenta, p. ej. gasto, no lo reducen). Al dar de baja el activo se
 * traslada a resultados acumulados (NIC 16 párr. 41).
 */
function superavitRevaluacion(ajustes = [], cuentaSuperavitId = null) {
  const total = ajustesVigentes(ajustes)
    .filter((a) => a.tipo === 'REVALUACION')
    .filter((a) => !a.cuentaContrapartidaId || Number(a.cuentaContrapartidaId) === Number(cuentaSuperavitId))
    .reduce((s, a) => s + num(a.valor), 0);
  return Math.max(0, round2(total));
}

const TARIFAS_IVA_VENTA = [15, 12, 5, 0];

// Base de la factura para una tarifa de IVA.
function baseFacturaPorTarifa(factura, tarifa) {
  return round2(num({ 15: factura.subtotal15, 12: factura.subtotal12, 5: factura.subtotal5, 0: factura.subtotal0 }[tarifa]));
}

function valorEnLibros(activo, depreciaciones = [], ajustes = []) {
  return resumenValor(activo, depreciaciones, ajustes).valorLibros;
}

// Base prorrateada a k meses, redondeada (k se acota a [0, n]).
function acumuladaTeorica(base, n, k) {
  if (n <= 0) return base;
  const kk = Math.min(Math.max(k, 0), n);
  return round2((base * kk) / n);
}

function siguientePeriodoActivo(activo, depreciaciones = []) {
  const vigentes = depreciacionesVigentes(depreciaciones);
  if (vigentes.length) return siguientePeriodo(vigentes[vigentes.length - 1].periodo);
  return periodoDeFecha(activo.fechaInicioDepreciacion);
}

/**
 * Qué corresponde depreciar a un activo en `periodo`.
 * Devuelve { estado, valor, acumulada, valorLibros, periodoEsperado } donde
 * estado ∈ DEPRECIAR | YA_REGISTRADO | NO_INICIA | PENDIENTE_ANTERIOR |
 * TOTALMENTE_DEPRECIADO | NO_DEPRECIABLE | INACTIVO.
 * `depreciable` es el flag de la categoría (terrenos = false).
 */
/**
 * Tramo de depreciación vigente para `periodo`: el original del activo o el
 * que abre el último ajuste anterior a ese período. Devuelve la base del
 * tramo (sin residual), sus meses (n) y los meses ya depreciados dentro de él.
 */
function tramoDepreciacion(activo, vigentes, ajustes, periodo) {
  const previos = ajustesVigentes(ajustes).filter((a) => a.periodo < periodo);
  const ultimo = previos[previos.length - 1];
  const residual = num(activo.valorResidual);
  if (ultimo) {
    return {
      base: round2(num(ultimo.valorLibrosDespues) - residual),
      n: Number(ultimo.vidaRestanteMeses) || 0,
      consumidos: vigentes.filter((d) => d.periodo > ultimo.periodo).length,
    };
  }
  const base = baseDepreciable(activo);
  const n = Number(activo.vidaUtilMeses);
  const cuotaExacta = n > 0 ? base / n : 0;
  // Meses ya consumidos: los equivalentes a la acumulada inicial más los
  // registrados en AELA. Para un activo nuevo es exactamente vigentes.length.
  const equivalentesInicial = cuotaExacta > 0 ? Math.round(num(activo.depreciacionAcumuladaInicial) / cuotaExacta) : 0;
  return { base, n, consumidos: equivalentesInicial + vigentes.length };
}

/**
 * Meses de vida útil que le quedan al activo después de su última
 * depreciación registrada (se usa como valor por defecto de un ajuste).
 */
function vidaRestanteActual(activo, depreciaciones = [], ajustes = []) {
  const vigentes = depreciacionesVigentes(depreciaciones);
  const t = tramoDepreciacion(activo, vigentes, ajustes, '9999-12');
  return Math.max(0, t.n - t.consumidos);
}

function calcularDepreciacionPeriodo(activo, depreciaciones, periodo, { depreciable = true, ajustes = [] } = {}) {
  const valor0 = resumenValor(activo, depreciaciones, ajustes);
  const restante = round2(valor0.valorLibros - num(activo.valorResidual));
  const sinCambio = (estado, extra = {}) => ({
    estado, valor: 0, acumulada: valor0.acumulada, valorLibros: valor0.valorLibros, ...extra,
  });

  if (!ESTADOS_VIGENTES.includes(activo.estado)) return sinCambio('INACTIVO');
  if (!depreciable || num(activo.vidaUtilMeses) <= 0) return sinCambio('NO_DEPRECIABLE');

  const vigentes = depreciacionesVigentes(depreciaciones);
  if (vigentes.some((d) => d.periodo === periodo)) return sinCambio('YA_REGISTRADO');

  const esperado = siguientePeriodoActivo(activo, depreciaciones);
  if (periodo < esperado) {
    // Antes del inicio o anterior a la última depreciación registrada.
    return sinCambio(vigentes.length ? 'YA_REGISTRADO' : 'NO_INICIA', { periodoEsperado: esperado });
  }
  if (restante <= 0) return sinCambio('TOTALMENTE_DEPRECIADO');
  if (periodo > esperado) return sinCambio('PENDIENTE_ANTERIOR', { periodoEsperado: esperado });

  const { base, n, consumidos } = tramoDepreciacion(activo, vigentes, ajustes, periodo);
  const k = consumidos + 1;
  let valor = k >= n
    ? restante
    : round2(acumuladaTeorica(base, n, k) - acumuladaTeorica(base, n, k - 1));
  valor = Math.min(valor, restante);
  if (valor <= 0) return sinCambio('TOTALMENTE_DEPRECIADO');

  return {
    estado: 'DEPRECIAR',
    valor,
    acumulada: round2(valor0.acumulada + valor),
    valorLibros: round2(valor0.valorLibros - valor),
    periodoEsperado: esperado,
  };
}

/**
 * Tabla de depreciación proyectada desde el próximo período del activo hasta
 * completar la base depreciable (máximo 600 meses).
 */
function proyectarDepreciacion(activo, depreciaciones = [], { depreciable = true, ajustes = [] } = {}) {
  const filas = [];
  if (!depreciable || num(activo.vidaUtilMeses) <= 0 || !ESTADOS_VIGENTES.includes(activo.estado)) return filas;
  const simuladas = depreciacionesVigentes(depreciaciones).map((d) => ({ periodo: d.periodo, valor: num(d.valor) }));
  let periodo = siguientePeriodoActivo(activo, simuladas);
  for (let i = 0; i < 600; i++) {
    const r = calcularDepreciacionPeriodo(activo, simuladas, periodo, { depreciable, ajustes });
    if (r.estado !== 'DEPRECIAR') break;
    filas.push({ periodo, valor: r.valor, acumulada: r.acumulada, valorLibros: r.valorLibros });
    simuladas.push({ periodo, valor: r.valor });
    periodo = siguientePeriodo(periodo);
  }
  return filas;
}

/**
 * Líneas del asiento de baja/venta. Devuelve importes; las cuentas las pone
 * quien arma el asiento.
 *   Debe  Depreciación acumulada (acumulada)
 *   Debe  Deterioro acumulado (deterioro)
 *   Debe  Contrapartida del cobro (valorVenta, solo venta)
 *   Haber Activo (costo, incluidas mejoras y revaluaciones)
 *   Diferencia → Haber ganancia / Debe pérdida
 */
function calcularBaja({ costo, acumulada, deterioro = 0, valorVenta = 0 }) {
  const c = round2(costo);
  const a = round2(acumulada);
  const d = round2(deterioro);
  const v = round2(valorVenta);
  const valorLibros = round2(c - a - d);
  const resultado = round2(v - valorLibros); // > 0 ganancia, < 0 pérdida
  return {
    costo: c,
    acumulada: a,
    deterioro: d,
    valorVenta: v,
    valorLibros,
    ganancia: resultado > 0 ? resultado : 0,
    perdida: resultado < 0 ? round2(-resultado) : 0,
  };
}

// Líneas del asiento único de depreciación del mes. El gasto se agrupa por
// cuenta y centro de costo del activo (para que los reportes por centro de
// costo reflejen la depreciación); la depreciación acumulada, solo por cuenta.
function agruparLineasDepreciacion(items) {
  const gastos = new Map();
  const acumuladas = new Map();
  for (const it of items) {
    const claveGasto = `${it.cuentaGastoDepId}|${it.centroCostoId || ''}`;
    const g = gastos.get(claveGasto) || {
      cuentaId: it.cuentaGastoDepId, centroCostoId: it.centroCostoId || null, categorias: new Set(), valor: 0,
    };
    g.valor = round2(g.valor + num(it.valor));
    if (it.categoriaNombre) g.categorias.add(it.categoriaNombre);
    gastos.set(claveGasto, g);

    const a = acumuladas.get(it.cuentaDepAcumuladaId) || { cuentaId: it.cuentaDepAcumuladaId, categorias: new Set(), valor: 0 };
    a.valor = round2(a.valor + num(it.valor));
    if (it.categoriaNombre) a.categorias.add(it.categoriaNombre);
    acumuladas.set(it.cuentaDepAcumuladaId, a);
  }
  const plano = (m) => [...m.values()].map((x) => ({ ...x, categorias: [...x.categorias] }));
  return { gastos: plano(gastos), acumuladas: plano(acumuladas) };
}

// ─── Cuentas y categorías predeterminadas ────────────────────────────

// Vida útil máxima según el art. 28 del Reglamento a la LRTI: inmuebles 5%
// anual (20 años), instalaciones/maquinaria/muebles 10% (10), vehículos 20%
// (5), equipos de cómputo y software 33% (3). Los terrenos no se deprecian.
const CATEGORIAS_PREDETERMINADAS = [
  {
    codigo: 'TERR', nombre: 'Terrenos', vidaUtilAnios: 0, depreciable: false,
    base: { activo: ['1.2.01.006', 'Terrenos'] },
    supercias: { activo: '1020101' },
  },
  {
    codigo: 'EDIF', nombre: 'Edificios', vidaUtilAnios: 20,
    base: { activo: ['1.2.01.004', 'Edificios'], depAcum: ['1.2.02.004', 'Depreciacion Acumulada Edificios'] },
    supercias: { activo: '1020102' },
  },
  {
    codigo: 'MAQ', nombre: 'Maquinaria y Equipo', vidaUtilAnios: 10,
    base: { activo: ['1.2.01.005', 'Maquinaria y Equipo'], depAcum: ['1.2.02.005', 'Depreciacion Acumulada Maquinaria y Equipo'] },
    supercias: { activo: '1020106' },
  },
  {
    codigo: 'MUEB', nombre: 'Muebles y Enseres', vidaUtilAnios: 10,
    base: { activo: ['1.2.01.002', 'Muebles y Enseres'], depAcum: ['1.2.02.002', 'Depreciacion Acumulada Muebles y Enseres'] },
    supercias: { activo: '1020105' },
  },
  {
    codigo: 'VEH', nombre: 'Vehiculos', vidaUtilAnios: 5,
    base: { activo: ['1.2.01.003', 'Vehiculos'], depAcum: ['1.2.02.003', 'Depreciacion Acumulada Vehiculos'] },
    supercias: { activo: '1020109' },
  },
  {
    codigo: 'COMP', nombre: 'Equipos de Computo', vidaUtilAnios: 3,
    base: { activo: ['1.2.01.001', 'Equipos de Computo'], depAcum: ['1.2.02.001', 'Depreciacion Acumulada Equipos de Computo'] },
    supercias: { activo: '1020108' },
  },
];

const CUENTA_GASTO_DEP = { base: ['5.1.03.001', 'Depreciacion'], supercias: '52022101' };
const CUENTA_DEP_ACUM_SUPERCIAS = '1020112';
// Cuentas de ajustes de valor, comunes a todas las categorías. En el plan
// base se crean bajo su grupo si no existen; en Supercias solo se usan.
const CUENTAS_AJUSTE = {
  base: {
    deterioroAcum: ['1.2.02.090', 'Deterioro Acumulado de Propiedad Planta y Equipo', 'ACTIVO', 'CREDITO'],
    gastoDeterioro: ['5.1.03.003', 'Deterioro de Propiedad Planta y Equipo', 'GASTO', 'DEBITO'],
    superavit: ['3.1.02.002', 'Superavit por Revaluacion de Propiedad Planta y Equipo', 'PATRIMONIO', 'CREDITO'],
  },
  supercias: { deterioroAcum: '1020113', gastoDeterioro: '52022301', superavit: '30502' },
};
const CUENTAS_RESULTADO_BAJA = {
  base: {
    ganancia: ['4.1.02.001', 'Otros Ingresos Operacionales'],
    perdida: ['5.1.03.002', 'Perdida en Baja de Activos Fijos'],
    resultadosAcumulados: ['3.1.03.002', 'Resultados Acumulados'],
  },
  supercias: { ganancia: '4305', perdida: '520228', resultadosAcumulados: '30601' },
};

const esCuentaUsable = (c) => Boolean(c && c.activo && c.aceptaMovimiento);

async function detectarPlan(db, empresaId) {
  const supercias = await db.plan_cuentas.findFirst({ where: { empresaId, codigo: '10201' }, select: { id: true } });
  return supercias ? 'supercias' : 'base';
}

// Busca la cuenta por código; si no existe y existe su cuenta padre, la crea.
// Nunca renombra ni modifica una cuenta existente (a diferencia de
// ensureCuentaMovimiento): si el código está ocupado por una cuenta que no
// acepta movimiento, devuelve null y la categoría queda sin esa cuenta.
async function buscarOCrearCuenta(db, empresaId, codigo, nombre, { tipo, naturaleza, crear = true }) {
  const existente = await db.plan_cuentas.findFirst({ where: { empresaId, codigo } });
  if (existente) return esCuentaUsable(existente) ? existente : null;
  if (!crear || !nombre) return null;
  const codigoPadre = codigo.split('.').slice(0, -1).join('.');
  const padre = codigoPadre ? await db.plan_cuentas.findFirst({ where: { empresaId, codigo: codigoPadre } }) : null;
  if (!padre) return null;
  return db.plan_cuentas.create({
    data: {
      empresaId, codigo, nombre, nivel: (padre.nivel || 3) + 1, tipo, naturaleza,
      codigoPadre, aceptaMovimiento: true, activo: true,
    },
  });
}

async function cuentasAjustePredeterminadas(db, empresaId, plan) {
  const resolver = async (clave) => {
    const def = CUENTAS_AJUSTE[plan][clave];
    if (plan === 'supercias') return buscarOCrearCuenta(db, empresaId, def, null, { crear: false });
    const [codigo, nombre, tipo, naturaleza] = def;
    return buscarOCrearCuenta(db, empresaId, codigo, nombre, { tipo, naturaleza });
  };
  return {
    deterioroAcum: await resolver('deterioroAcum'),
    gastoDeterioro: await resolver('gastoDeterioro'),
    superavit: await resolver('superavit'),
  };
}

/**
 * Crea las categorías predeterminadas que falten. En las que ya existen con
 * el mismo código, solo completa los campos de la fase PRO que estén vacíos
 * (cuentas de deterioro y revaluación, vida útil tributaria); no cambia nada
 * que el usuario haya configurado.
 */
async function crearCategoriasPredeterminadas({ db = prisma, empresaId }) {
  const plan = await detectarPlan(db, empresaId);
  const existentes = await db.activos_fijos_categorias.findMany({ where: { empresaId } });
  const porCodigo = new Map(existentes.map((c) => [c.codigo, c]));

  const gasto = plan === 'supercias'
    ? await buscarOCrearCuenta(db, empresaId, CUENTA_GASTO_DEP.supercias, null, { crear: false })
    : await buscarOCrearCuenta(db, empresaId, ...CUENTA_GASTO_DEP.base, { tipo: 'GASTO', naturaleza: 'DEBITO' });
  const depAcumSupercias = plan === 'supercias'
    ? await buscarOCrearCuenta(db, empresaId, CUENTA_DEP_ACUM_SUPERCIAS, null, { crear: false })
    : null;
  const ajuste = await cuentasAjustePredeterminadas(db, empresaId, plan);

  const creadas = [];
  const completadas = [];
  for (const def of CATEGORIAS_PREDETERMINADAS) {
    const depreciableDef = def.depreciable !== false;
    const camposPro = {
      cuentaDeterioroAcumId: ajuste.deterioroAcum?.id ?? null,
      cuentaGastoDeterioroId: ajuste.gastoDeterioro?.id ?? null,
      cuentaSuperavitRevalId: ajuste.superavit?.id ?? null,
      vidaUtilTributariaAnios: depreciableDef ? def.vidaUtilAnios : null,
      camposFicha: CAMPOS_FICHA_PREDETERMINADOS[def.codigo] || undefined,
    };
    const existente = porCodigo.get(def.codigo);
    if (existente) {
      const faltantes = Object.fromEntries(Object.entries(camposPro)
        .filter(([k, v]) => v != null && existente[k] == null));
      if (Object.keys(faltantes).length) {
        completadas.push(await db.activos_fijos_categorias.update({ where: { id: existente.id }, data: faltantes }));
      }
      continue;
    }
    let cuentaActivo;
    let cuentaDep = null;
    if (plan === 'supercias') {
      cuentaActivo = await buscarOCrearCuenta(db, empresaId, def.supercias.activo, null, { crear: false });
      cuentaDep = def.depreciable === false ? null : depAcumSupercias;
    } else {
      cuentaActivo = await buscarOCrearCuenta(db, empresaId, ...def.base.activo, { tipo: 'ACTIVO', naturaleza: 'DEBITO' });
      if (def.base.depAcum) {
        cuentaDep = await buscarOCrearCuenta(db, empresaId, ...def.base.depAcum, { tipo: 'ACTIVO', naturaleza: 'CREDITO' });
      }
    }
    const depreciable = def.depreciable !== false;
    creadas.push(await db.activos_fijos_categorias.create({
      data: {
        empresaId,
        codigo: def.codigo,
        nombre: def.nombre,
        vidaUtilAnios: def.vidaUtilAnios,
        depreciable,
        cuentaActivoId: cuentaActivo?.id ?? null,
        cuentaDepAcumuladaId: depreciable ? (cuentaDep?.id ?? null) : null,
        cuentaGastoDepId: depreciable ? (gasto?.id ?? null) : null,
        ...camposPro,
      },
    }));
  }
  return { plan, creadas, completadas };
}

async function cuentasResultadoBajaSugeridas({ db = prisma, empresaId }) {
  const plan = await detectarPlan(db, empresaId);
  if (plan === 'supercias') {
    const [ganancia, perdida, resultadosAcumulados] = await Promise.all([
      buscarOCrearCuenta(db, empresaId, CUENTAS_RESULTADO_BAJA.supercias.ganancia, null, { crear: false }),
      buscarOCrearCuenta(db, empresaId, CUENTAS_RESULTADO_BAJA.supercias.perdida, null, { crear: false }),
      buscarOCrearCuenta(db, empresaId, CUENTAS_RESULTADO_BAJA.supercias.resultadosAcumulados, null, { crear: false }),
    ]);
    return { ganancia, perdida, resultadosAcumulados };
  }
  const [ganancia, perdida, resultadosAcumulados] = await Promise.all([
    buscarOCrearCuenta(db, empresaId, ...CUENTAS_RESULTADO_BAJA.base.ganancia, { tipo: 'INGRESO', naturaleza: 'CREDITO', crear: false }),
    buscarOCrearCuenta(db, empresaId, ...CUENTAS_RESULTADO_BAJA.base.perdida, { tipo: 'GASTO', naturaleza: 'DEBITO', crear: false }),
    buscarOCrearCuenta(db, empresaId, ...CUENTAS_RESULTADO_BAJA.base.resultadosAcumulados, { tipo: 'PATRIMONIO', naturaleza: 'CREDITO', crear: false }),
  ]);
  return { ganancia, perdida, resultadosAcumulados };
}

// ─── Validaciones de BD ──────────────────────────────────────────────

// Mismo criterio que validarPeriodoAbiertoParaFecha de routes/contabilidad.js:
// si la empresa no usa períodos contables no se valida; si los usa, la fecha
// debe caer en un período ABIERTO.
async function validarPeriodoAbierto(db, empresaId, fecha) {
  const total = await db.periodos_contables.count({ where: { empresaId } });
  if (!total) return;
  const d = new Date(fecha);
  const periodo = await db.periodos_contables.findFirst({
    where: { empresaId, fechaInicio: { lte: d }, fechaFin: { gte: d } },
  });
  if (!periodo) throw new Error('La fecha no pertenece a un período contable registrado');
  if (periodo.estado !== 'ABIERTO') throw new Error(`El período contable ${periodo.codigo} se encuentra cerrado`);
}

async function obtenerCuenta(db, empresaId, id, etiqueta) {
  if (!id) throw new Error(`Falta configurar la cuenta de ${etiqueta}`);
  const cuenta = await db.plan_cuentas.findFirst({ where: { id: Number(id), empresaId } });
  if (!esCuentaUsable(cuenta)) throw new Error(`La cuenta de ${etiqueta} no existe, está inactiva o no acepta movimiento`);
  return cuenta;
}

async function siguienteCodigoActivo(db, empresaId) {
  const filas = await db.activos_fijos.findMany({
    where: { empresaId, codigo: { startsWith: 'AF-' } },
    select: { codigo: true },
  });
  const max = filas.reduce((m, f) => {
    const n = Number.parseInt(String(f.codigo).slice(3), 10);
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  return `AF-${String(max + 1).padStart(5, '0')}`;
}

// ─── Operaciones ─────────────────────────────────────────────────────

/**
 * Registra el asiento de alta (Debe activo / Haber contrapartida).
 * Solo para origen ADQUISICION o para reclasificar una compra ya registrada
 * a una cuenta de gasto; SALDO_INICIAL nunca genera asiento.
 */
async function crearAsientoAlta({ db, activo, categoria, cuentaContrapartidaId, usuarioId }) {
  const fecha = fechaSoloDia(activo.fechaAdquisicion);
  await validarPeriodoAbierto(db, activo.empresaId, fecha);
  const cuentaActivo = await obtenerCuenta(db, activo.empresaId, categoria.cuentaActivoId, `activo de la categoría ${categoria.nombre}`);
  const contra = await obtenerCuenta(db, activo.empresaId, cuentaContrapartidaId, 'contrapartida del alta');
  const costo = round2(activo.costoAdquisicion);
  return crearAsientoContable({
    empresaId: activo.empresaId,
    fecha,
    descripcion: `Alta de activo fijo ${activo.codigo} — ${activo.nombre}`,
    tipo: 'ACTIVO_FIJO_ALTA',
    referencia: `AF-ALTA-${activo.id}`,
    usuarioId,
    detalles: [
      { cuentaId: cuentaActivo.id, descripcion: `${activo.codigo} ${activo.nombre}`, debe: costo, haber: 0, centroCostoId: activo.centroCostoId },
      { cuentaId: contra.id, descripcion: activo.proveedorNombre ? `Adquisición a ${activo.proveedorNombre}` : 'Adquisición de activo fijo', debe: 0, haber: costo },
    ],
    tx: db,
  });
}

/**
 * Calcula (simular=true) o registra la depreciación de `periodo` para todos
 * los activos vigentes de la empresa. Registra un solo asiento con una línea
 * de gasto y una de depreciación acumulada por cada par de cuentas.
 */
async function generarDepreciacionPeriodo({ db = prisma, empresaId, periodo, usuarioId = null, simular = false }) {
  if (!esPeriodoValido(periodo)) throw new Error('Período inválido; use el formato AAAA-MM');

  const activos = await db.activos_fijos.findMany({
    where: { empresaId, estado: { in: ESTADOS_VIGENTES } },
    include: {
      categoria: true,
      depreciaciones: { where: { anulada: false } },
      ajustes: { where: { anulado: false } },
    },
    orderBy: { codigo: 'asc' },
  });

  const items = [];
  const omitidos = [];
  for (const a of activos) {
    const r = calcularDepreciacionPeriodo(a, a.depreciaciones, periodo, {
      depreciable: a.categoria?.depreciable !== false, ajustes: a.ajustes,
    });
    const fila = {
      activoFijoId: a.id, codigo: a.codigo, nombre: a.nombre,
      categoriaId: a.categoriaId, categoriaNombre: a.categoria?.nombre,
      cuentaGastoDepId: a.categoria?.cuentaGastoDepId ?? null,
      cuentaDepAcumuladaId: a.categoria?.cuentaDepAcumuladaId ?? null,
      centroCostoId: a.centroCostoId ?? null,
      ...r,
    };
    if (r.estado === 'DEPRECIAR') items.push(fila);
    else if (!['NO_DEPRECIABLE', 'INACTIVO'].includes(r.estado)) omitidos.push(fila);
  }

  const total = round2(items.reduce((s, i) => s + i.valor, 0));
  const pendientes = omitidos.filter((o) => o.estado === 'PENDIENTE_ANTERIOR');
  const sinCuentas = items.filter((i) => !i.cuentaGastoDepId || !i.cuentaDepAcumuladaId);
  const resumen = { periodo, fecha: fechaFinPeriodo(periodo), total, items, omitidos, pendientes, sinCuentas };

  if (simular) return resumen;

  if (!items.length) throw new Error(`No hay depreciación por registrar en ${periodo}`);
  if (sinCuentas.length) {
    const cats = [...new Set(sinCuentas.map((i) => i.categoriaNombre))].join(', ');
    throw new Error(`Configure las cuentas de gasto y depreciación acumulada de: ${cats}`);
  }

  const fecha = fechaFinPeriodo(periodo);
  await validarPeriodoAbierto(db, empresaId, fecha);

  return db.$transaction(async (tx) => {
    // Revalidar dentro de la transacción: evita duplicar si dos usuarios
    // generan el mismo período a la vez.
    const yaExisten = await tx.activos_fijos_depreciaciones.findMany({
      where: { empresaId, periodo, anulada: false, activoFijoId: { in: items.map((i) => i.activoFijoId) } },
      select: { activoFijoId: true },
    });
    if (yaExisten.length) throw new Error(`La depreciación de ${periodo} ya fue registrada para ${yaExisten.length} activo(s); recargue la vista previa`);

    const { gastos, acumuladas } = agruparLineasDepreciacion(items);
    const detalles = [
      ...gastos.map((g) => ({
        cuentaId: g.cuentaId, centroCostoId: g.centroCostoId,
        descripcion: `Depreciación ${periodo} — ${g.categorias.join(', ')}`, debe: g.valor, haber: 0,
      })),
      ...acumuladas.map((g) => ({
        cuentaId: g.cuentaId, descripcion: `Depreciación acumulada ${periodo} — ${g.categorias.join(', ')}`, debe: 0, haber: g.valor,
      })),
    ];

    const asiento = await crearAsientoContable({
      empresaId,
      fecha,
      descripcion: `Depreciación de activos fijos ${periodo}`,
      tipo: 'DEPRECIACION_ACTIVO_FIJO',
      referencia: `AF-DEP-${periodo}`,
      usuarioId,
      detalles,
      tx,
    });

    for (const it of items) {
      await tx.activos_fijos_depreciaciones.create({
        data: {
          empresaId, activoFijoId: it.activoFijoId, periodo, fecha,
          valor: it.valor, acumulada: it.acumulada, valorLibros: it.valorLibros,
          asientoId: asiento.id, usuarioId,
        },
      });
      const base = round2(it.valorLibros);
      const activo = activos.find((a) => a.id === it.activoFijoId);
      if (round2(base - num(activo.valorResidual)) <= 0) {
        await tx.activos_fijos.update({ where: { id: it.activoFijoId }, data: { estado: 'DEPRECIADO' } });
      }
    }

    return { ...resumen, asiento: { id: asiento.id, numero: asiento.numero } };
  });
}

// Último período con depreciación vigente de la empresa (o null).
async function ultimoPeriodoDepreciado(db, empresaId) {
  const ultima = await db.activos_fijos_depreciaciones.findFirst({
    where: { empresaId, anulada: false },
    orderBy: { periodo: 'desc' },
    select: { periodo: true },
  });
  return ultima?.periodo || null;
}

/**
 * Anula la depreciación de `periodo` (solo el último período registrado, para
 * no dejar huecos): asiento de reverso y filas marcadas como anuladas.
 */
async function anularDepreciacionPeriodo({ db = prisma, empresaId, periodo, usuarioId = null }) {
  if (!esPeriodoValido(periodo)) throw new Error('Período inválido; use el formato AAAA-MM');
  const ultimo = await ultimoPeriodoDepreciado(db, empresaId);
  if (!ultimo) throw new Error('No hay depreciaciones registradas');
  if (ultimo !== periodo) throw new Error(`Solo se puede anular el último período depreciado (${ultimo})`);

  const filas = await db.activos_fijos_depreciaciones.findMany({ where: { empresaId, periodo, anulada: false } });
  const idsActivos = filas.map((f) => f.activoFijoId);
  const bajas = await db.activos_fijos.count({ where: { id: { in: idsActivos }, estado: { notIn: ESTADOS_VIGENTES } } });
  if (bajas) throw new Error('Hay activos dados de baja que incluyen esta depreciación; no se puede anular');
  // Un ajuste registrado en ese mes o después partió del valor en libros que
  // incluye esta depreciación: hay que anularlo primero.
  const ajustesPosteriores = await db.activos_fijos_ajustes.count({
    where: { empresaId, activoFijoId: { in: idsActivos }, anulado: false, periodo: { gte: periodo } },
  });
  if (ajustesPosteriores) throw new Error('Hay ajustes de valor registrados en ese mes o después; anúlelos antes de anular la depreciación');

  const fecha = fechaFinPeriodo(periodo);
  await validarPeriodoAbierto(db, empresaId, fecha);

  const asientoIds = [...new Set(filas.map((f) => f.asientoId).filter(Boolean))];
  return db.$transaction(async (tx) => {
    const reversos = [];
    for (const asientoId of asientoIds) {
      const original = await tx.asientos_contables.findFirst({
        where: { id: asientoId, empresaId },
        include: { detalles: true },
      });
      if (!original) continue;
      const reverso = await crearAsientoContable({
        empresaId,
        fecha,
        descripcion: `Reverso depreciación de activos fijos ${periodo} (asiento ${original.numero})`,
        tipo: 'DEPRECIACION_ACTIVO_FIJO_REVERSO',
        referencia: `AF-DEP-REV-${periodo}`,
        usuarioId,
        detalles: original.detalles.map((d) => ({
          cuentaId: d.cuentaId,
          centroCostoId: d.centroCostoId,
          descripcion: `Reverso: ${d.descripcion || ''}`.slice(0, 250),
          debe: num(d.haber),
          haber: num(d.debe),
        })),
        tx,
      });
      reversos.push({ id: reverso.id, numero: reverso.numero });
    }
    await tx.activos_fijos_depreciaciones.updateMany({ where: { empresaId, periodo, anulada: false }, data: { anulada: true } });
    await tx.activos_fijos.updateMany({ where: { id: { in: idsActivos }, estado: 'DEPRECIADO' }, data: { estado: 'ACTIVO' } });
    return { periodo, activos: idsActivos.length, reversos };
  });
}

/**
 * Baja (BAJA) o venta (VENDIDO) de un activo con su asiento.
 */
async function registrarBaja({
  db = prisma, empresaId, activoId, tipo, fecha, motivo, valorVenta = 0,
  cuentaContrapartidaId = null, cuentaGananciaId = null, cuentaPerdidaId = null, usuarioId = null,
  trasladarSuperavit = true, cuentaResultadosAcumuladosId = null, facturaVentaId = null, tarifaIvaVenta = null,
}) {
  if (!['BAJA', 'VENTA'].includes(tipo)) throw new Error('Tipo de baja inválido (BAJA o VENTA)');
  const fechaBaja = fechaSoloDia(fecha);
  if (!fechaBaja) throw new Error('La fecha de baja es obligatoria');
  if (!motivo || !String(motivo).trim()) throw new Error('El motivo es obligatorio');
  const venta = tipo === 'VENTA' ? round2(valorVenta) : 0;
  if (tipo === 'VENTA' && venta <= 0) throw new Error('El valor de venta debe ser mayor a cero');

  const activo = await db.activos_fijos.findFirst({
    where: { id: Number(activoId), empresaId },
    include: { categoria: true, depreciaciones: { where: { anulada: false } }, ajustes: { where: { anulado: false } } },
  });
  if (!activo) throw new Error('Activo fijo no encontrado');
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo ya fue dado de baja');
  if (fechaBaja < fechaSoloDia(activo.fechaAdquisicion)) throw new Error('La fecha de baja es anterior a la adquisición');
  const periodoBaja = periodoDeFecha(fechaBaja);
  const posteriores = activo.depreciaciones.filter((d) => d.periodo > periodoBaja);
  if (posteriores.length) throw new Error(`Hay depreciaciones registradas después de la fecha de baja (${posteriores.map((d) => d.periodo).join(', ')})`);
  const ajustesPost = activo.ajustes.filter((a) => a.periodo > periodoBaja);
  if (ajustesPost.length) throw new Error('Hay ajustes de valor registrados después de la fecha de baja');

  const valor = resumenValor(activo, activo.depreciaciones, activo.ajustes);
  const calc = calcularBaja({ costo: valor.costoTotal, acumulada: valor.acumulada, deterioro: valor.deterioro, valorVenta: venta });
  await validarPeriodoAbierto(db, empresaId, fechaBaja);

  // Factura de venta emitida en AELA (opcional): permite informar la venta
  // como activo fijo en el F104.
  let factura = null;
  let tarifa = null;
  if (tipo === 'VENTA' && facturaVentaId) {
    factura = await db.facturas.findFirst({
      where: { id: Number(facturaVentaId), empresaId, anulada: false, estadoSri: { in: ['AUTORIZADO', 'HISTORICO'] } },
      select: { id: true, numeroFactura: true, subtotal0: true, subtotal5: true, subtotal12: true, subtotal15: true },
    });
    if (!factura) throw new Error('La factura de venta no existe, está anulada o no está autorizada');
    tarifa = tarifaIvaVenta === null || tarifaIvaVenta === undefined || tarifaIvaVenta === ''
      ? TARIFAS_IVA_VENTA.find((t) => baseFacturaPorTarifa(factura, t) >= venta)
      : Number(tarifaIvaVenta);
    if (!TARIFAS_IVA_VENTA.includes(tarifa)) throw new Error(`La factura ${factura.numeroFactura} no tiene una base que cubra el valor de venta`);
    const vinculados = await db.activos_fijos.findMany({
      where: { empresaId, facturaVentaId: factura.id, tarifaIvaVenta: tarifa, id: { not: activo.id } },
      select: { valorVenta: true },
    });
    const usado = round2(vinculados.reduce((s, a) => s + num(a.valorVenta), 0));
    const disponible = round2(baseFacturaPorTarifa(factura, tarifa) - usado);
    if (venta > disponible) {
      throw new Error(`El valor de venta (${venta.toFixed(2)}) supera la base con IVA ${tarifa}% disponible en la factura ${factura.numeroFactura} (${disponible.toFixed(2)})`);
    }
  }

  const cat = activo.categoria;
  const cuentaActivo = await obtenerCuenta(db, empresaId, cat.cuentaActivoId, `activo de la categoría ${cat.nombre}`);
  const superavit = trasladarSuperavit ? superavitRevaluacion(activo.ajustes, cat.cuentaSuperavitRevalId) : 0;
  let lineasSuperavit = [];
  if (superavit > 0) {
    const sup = await obtenerCuenta(db, empresaId, cat.cuentaSuperavitRevalId, `superávit por revaluación de la categoría ${cat.nombre}`);
    // Sin cuenta indicada se usa la sugerida (3.1.03.002 / 30601).
    const idAcumulados = cuentaResultadosAcumuladosId || (await cuentasResultadoBajaSugeridas({ db, empresaId })).resultadosAcumulados?.id;
    const acumulados = await obtenerCuenta(db, empresaId, idAcumulados, 'resultados acumulados (traslado del superávit)');
    lineasSuperavit = [
      { cuentaId: sup.id, descripcion: `Superávit realizado ${activo.codigo}`, debe: superavit, haber: 0 },
      { cuentaId: acumulados.id, descripcion: `Superávit realizado ${activo.codigo} (NIC 16 p.41)`, debe: 0, haber: superavit },
    ];
  }
  const detalles = [];
  if (calc.acumulada > 0) {
    const dep = await obtenerCuenta(db, empresaId, cat.cuentaDepAcumuladaId, `depreciación acumulada de la categoría ${cat.nombre}`);
    detalles.push({ cuentaId: dep.id, descripcion: `Depreciación acumulada ${activo.codigo}`, debe: calc.acumulada, haber: 0 });
  }
  if (calc.deterioro > 0) {
    const det = await obtenerCuenta(db, empresaId, cat.cuentaDeterioroAcumId, `deterioro acumulado de la categoría ${cat.nombre}`);
    detalles.push({ cuentaId: det.id, descripcion: `Deterioro acumulado ${activo.codigo}`, debe: calc.deterioro, haber: 0 });
  }
  if (calc.valorVenta > 0) {
    const contra = await obtenerCuenta(db, empresaId, cuentaContrapartidaId, 'contrapartida de la venta');
    detalles.push({ cuentaId: contra.id, descripcion: `Venta de ${activo.codigo}`, debe: calc.valorVenta, haber: 0 });
  }
  if (calc.perdida > 0) {
    const perdida = await obtenerCuenta(db, empresaId, cuentaPerdidaId, 'pérdida en baja de activos');
    detalles.push({ cuentaId: perdida.id, descripcion: `Pérdida en ${tipo === 'VENTA' ? 'venta' : 'baja'} de ${activo.codigo}`, debe: calc.perdida, haber: 0, centroCostoId: activo.centroCostoId });
  }
  detalles.push({ cuentaId: cuentaActivo.id, descripcion: `Baja ${activo.codigo} ${activo.nombre}`, debe: 0, haber: calc.costo });
  if (calc.ganancia > 0) {
    const ganancia = await obtenerCuenta(db, empresaId, cuentaGananciaId, 'ganancia en venta de activos');
    detalles.push({ cuentaId: ganancia.id, descripcion: `Ganancia en venta de ${activo.codigo}`, debe: 0, haber: calc.ganancia });
  }
  detalles.push(...lineasSuperavit);

  return db.$transaction(async (tx) => {
    const asiento = await crearAsientoContable({
      empresaId,
      fecha: fechaBaja,
      descripcion: `${tipo === 'VENTA' ? 'Venta' : 'Baja'} de activo fijo ${activo.codigo} — ${activo.nombre}`,
      tipo: 'ACTIVO_FIJO_BAJA',
      referencia: `AF-BAJA-${activo.id}`,
      usuarioId,
      detalles,
      tx,
    });
    const actualizado = await tx.activos_fijos.update({
      where: { id: activo.id },
      data: {
        estado: tipo === 'VENTA' ? 'VENDIDO' : 'BAJA',
        fechaBaja,
        motivoBaja: String(motivo).trim().slice(0, 500),
        valorVenta: tipo === 'VENTA' ? calc.valorVenta : null,
        facturaVentaId: factura?.id ?? null,
        tarifaIvaVenta: factura ? tarifa : null,
        superavitTrasladado: superavit > 0 ? superavit : null,
        asientoBajaId: asiento.id,
      },
    });
    return { activo: actualizado, calculo: { ...calc, superavit }, asiento: { id: asiento.id, numero: asiento.numero } };
  });
}

// ─── Ajustes de valor (fase PRO) ─────────────────────────────────────

const ETIQUETA_AJUSTE = {
  MEJORA: 'Mejora',
  REVALUACION: 'Revaluación',
  DETERIORO: 'Deterioro',
  REVERSION_DETERIORO: 'Reversión de deterioro',
};

// DEPRECIADO ⇄ ACTIVO según quede o no valor por depreciar.
function estadoSegunValor(activo, valorLibros, depreciable) {
  if (!depreciable) return activo.estado;
  const pendiente = round2(valorLibros - num(activo.valorResidual)) > 0;
  if (activo.estado === 'DEPRECIADO' && pendiente) return 'ACTIVO';
  if (activo.estado === 'ACTIVO' && !pendiente) return 'DEPRECIADO';
  return activo.estado;
}

/**
 * Registra una mejora, revaluación, deterioro o reversión de deterioro con su
 * asiento. El ajuste se aplica al cierre del mes de `fecha`: la depreciación
 * debe estar registrada hasta ese mes, y desde el mes siguiente se deprecia
 * el nuevo valor en libros en la vida útil restante.
 *
 *   MEJORA               Debe activo / Haber contrapartida (caja, banco, CxP)
 *   REVALUACION (+)      Debe activo / Haber superávit por revaluación
 *   REVALUACION (−)      Debe contrapartida (superávit o pérdida) / Haber activo
 *   DETERIORO            Debe gasto por deterioro / Haber deterioro acumulado
 *   REVERSION_DETERIORO  Debe deterioro acumulado / Haber contrapartida (ingreso)
 */
async function registrarAjuste({
  db = prisma, empresaId, activoId, tipo, fecha, valor, nuevoValor, vidaRestanteMeses,
  descripcion, cuentaContrapartidaId = null, usuarioId = null,
}) {
  if (!TIPOS_AJUSTE.includes(tipo)) throw new Error('Tipo de ajuste inválido');
  const fechaAj = fechaSoloDia(fecha);
  if (!fechaAj) throw new Error('La fecha del ajuste es obligatoria');

  const activo = await db.activos_fijos.findFirst({
    where: { id: Number(activoId), empresaId },
    include: { categoria: true, depreciaciones: { where: { anulada: false } }, ajustes: { where: { anulado: false } } },
  });
  if (!activo) throw new Error('Activo fijo no encontrado');
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo está dado de baja');
  if (fechaAj < fechaSoloDia(activo.fechaAdquisicion)) throw new Error('La fecha del ajuste es anterior a la adquisición');

  const periodo = periodoDeFecha(fechaAj);
  if (activo.depreciaciones.some((d) => d.periodo > periodo)) throw new Error('Hay depreciaciones registradas después de la fecha del ajuste');
  if (activo.ajustes.some((a) => a.periodo > periodo)) throw new Error('Hay ajustes registrados después de esa fecha');

  const cat = activo.categoria;
  const depreciable = cat?.depreciable !== false && num(activo.vidaUtilMeses) > 0;
  const v0 = resumenValor(activo, activo.depreciaciones, activo.ajustes);
  const residual = num(activo.valorResidual);
  if (depreciable && round2(v0.valorLibros - residual) > 0) {
    const esperado = siguientePeriodoActivo(activo, activo.depreciaciones);
    if (esperado <= periodo) throw new Error(`Registre primero la depreciación de ${esperado} a ${periodo}; el ajuste se aplica sobre el valor en libros al cierre del mes`);
  }

  let importe;
  if (tipo === 'REVALUACION') {
    const nuevo = round2(nuevoValor);
    if (nuevo <= 0) throw new Error('Indique el nuevo valor razonable del activo');
    importe = round2(nuevo - v0.valorLibros);
    if (importe === 0) throw new Error('El nuevo valor es igual al valor en libros');
  } else {
    importe = round2(valor);
    if (importe <= 0) throw new Error('El valor del ajuste debe ser mayor a cero');
    if (tipo === 'DETERIORO' && importe > round2(v0.valorLibros - (depreciable ? residual : 0))) {
      throw new Error(`El deterioro no puede superar el valor en libros depreciable ($${round2(v0.valorLibros - (depreciable ? residual : 0)).toFixed(2)})`);
    }
    if (tipo === 'REVERSION_DETERIORO' && importe > v0.deterioro) {
      throw new Error(`La reversión no puede superar el deterioro acumulado ($${v0.deterioro.toFixed(2)})`);
    }
  }
  const efecto = tipo === 'DETERIORO' ? -importe : importe;
  const valorDespues = round2(v0.valorLibros + efecto);

  let vidaRestante = 0;
  if (depreciable) {
    vidaRestante = vidaRestanteMeses === undefined || vidaRestanteMeses === null || vidaRestanteMeses === ''
      ? vidaRestanteActual(activo, activo.depreciaciones, activo.ajustes)
      : Number.parseInt(vidaRestanteMeses, 10);
    if (!Number.isFinite(vidaRestante) || vidaRestante < 0 || vidaRestante > 1200) throw new Error('La vida útil restante debe estar entre 0 y 1200 meses');
    if (vidaRestante === 0 && round2(valorDespues - residual) > 0) throw new Error('Indique la vida útil restante en meses para depreciar el nuevo valor');
  }

  await validarPeriodoAbierto(db, empresaId, fechaAj);
  const cuenta = (id, etiqueta) => obtenerCuenta(db, empresaId, id, etiqueta);
  const ref = `${activo.codigo} ${activo.nombre}`;
  const cc = activo.centroCostoId;
  const monto = Math.abs(importe);
  let detalles;
  if (tipo === 'MEJORA') {
    const [act, contra] = [await cuenta(cat.cuentaActivoId, `activo de la categoría ${cat.nombre}`), await cuenta(cuentaContrapartidaId, 'contrapartida de la mejora')];
    detalles = [
      { cuentaId: act.id, descripcion: `Mejora ${ref}`, debe: monto, haber: 0, centroCostoId: cc },
      { cuentaId: contra.id, descripcion: `Mejora ${ref}`, debe: 0, haber: monto },
    ];
  } else if (tipo === 'REVALUACION') {
    const act = await cuenta(cat.cuentaActivoId, `activo de la categoría ${cat.nombre}`);
    const contra = await cuenta(cuentaContrapartidaId || cat.cuentaSuperavitRevalId, 'superávit por revaluación o contrapartida');
    detalles = importe > 0
      ? [
        { cuentaId: act.id, descripcion: `Revaluación ${ref}`, debe: monto, haber: 0 },
        { cuentaId: contra.id, descripcion: `Superávit por revaluación ${ref}`, debe: 0, haber: monto },
      ]
      : [
        { cuentaId: contra.id, descripcion: `Revaluación (disminución) ${ref}`, debe: monto, haber: 0, centroCostoId: cc },
        { cuentaId: act.id, descripcion: `Revaluación (disminución) ${ref}`, debe: 0, haber: monto },
      ];
  } else if (tipo === 'DETERIORO') {
    const gasto = await cuenta(cuentaContrapartidaId || cat.cuentaGastoDeterioroId, 'gasto por deterioro');
    const acum = await cuenta(cat.cuentaDeterioroAcumId, `deterioro acumulado de la categoría ${cat.nombre}`);
    detalles = [
      { cuentaId: gasto.id, descripcion: `Deterioro ${ref}`, debe: monto, haber: 0, centroCostoId: cc },
      { cuentaId: acum.id, descripcion: `Deterioro acumulado ${ref}`, debe: 0, haber: monto },
    ];
  } else {
    const acum = await cuenta(cat.cuentaDeterioroAcumId, `deterioro acumulado de la categoría ${cat.nombre}`);
    const contra = await cuenta(cuentaContrapartidaId, 'ingreso por reversión del deterioro');
    detalles = [
      { cuentaId: acum.id, descripcion: `Reversión de deterioro ${ref}`, debe: monto, haber: 0 },
      { cuentaId: contra.id, descripcion: `Reversión de deterioro ${ref}`, debe: 0, haber: monto },
    ];
  }

  return db.$transaction(async (tx) => {
    const asiento = await crearAsientoContable({
      empresaId,
      fecha: fechaAj,
      descripcion: `${ETIQUETA_AJUSTE[tipo]} de activo fijo ${ref}${descripcion ? ` — ${String(descripcion).slice(0, 200)}` : ''}`,
      tipo: `ACTIVO_FIJO_${tipo}`,
      referencia: `AF-AJ-${activo.id}-${periodo}`,
      usuarioId,
      detalles,
      tx,
    });
    const ajuste = await tx.activos_fijos_ajustes.create({
      data: {
        empresaId, activoFijoId: activo.id, tipo, fecha: fechaAj, periodo,
        valor: importe, valorLibrosAntes: v0.valorLibros, valorLibrosDespues: valorDespues,
        vidaRestanteMeses: vidaRestante, descripcion: descripcion ? String(descripcion).slice(0, 500) : null,
        cuentaContrapartidaId: cuentaContrapartidaId || null, asientoId: asiento.id, usuarioId,
      },
    });
    const estado = estadoSegunValor(activo, valorDespues, depreciable);
    if (estado !== activo.estado) await tx.activos_fijos.update({ where: { id: activo.id }, data: { estado } });
    return { ajuste, asiento: { id: asiento.id, numero: asiento.numero }, valorLibrosAntes: v0.valorLibros, valorLibrosDespues: valorDespues };
  });
}

/**
 * Anula el último ajuste de un activo (sin depreciaciones posteriores) con un
 * asiento de reverso.
 */
async function anularAjuste({ db = prisma, empresaId, ajusteId, usuarioId = null }) {
  const ajuste = await db.activos_fijos_ajustes.findFirst({ where: { id: Number(ajusteId), empresaId, anulado: false } });
  if (!ajuste) throw new Error('Ajuste no encontrado o ya anulado');
  const activo = await db.activos_fijos.findFirst({
    where: { id: ajuste.activoFijoId, empresaId },
    include: { categoria: true, depreciaciones: { where: { anulada: false } }, ajustes: { where: { anulado: false } } },
  });
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo está dado de baja');
  const ultimo = ajustesVigentes(activo.ajustes).pop();
  if (ultimo.id !== ajuste.id) throw new Error('Solo se puede anular el último ajuste del activo');
  if (activo.depreciaciones.some((d) => d.periodo > ajuste.periodo)) {
    throw new Error('Hay depreciaciones registradas después del ajuste; anúlelas primero');
  }
  const fechaReverso = fechaSoloDia(ajuste.fecha);
  await validarPeriodoAbierto(db, empresaId, fechaReverso);

  return db.$transaction(async (tx) => {
    let reverso = null;
    if (ajuste.asientoId) {
      const original = await tx.asientos_contables.findFirst({ where: { id: ajuste.asientoId, empresaId }, include: { detalles: true } });
      if (original) {
        reverso = await crearAsientoContable({
          empresaId,
          fecha: fechaReverso,
          descripcion: `Reverso ${ETIQUETA_AJUSTE[ajuste.tipo].toLowerCase()} de activo fijo ${activo.codigo} (asiento ${original.numero})`,
          tipo: `ACTIVO_FIJO_${ajuste.tipo}_REVERSO`,
          referencia: `AF-AJ-REV-${ajuste.id}`,
          usuarioId,
          detalles: original.detalles.map((d) => ({
            cuentaId: d.cuentaId, centroCostoId: d.centroCostoId,
            descripcion: `Reverso: ${d.descripcion || ''}`.slice(0, 250), debe: num(d.haber), haber: num(d.debe),
          })),
          tx,
        });
      }
    }
    await tx.activos_fijos_ajustes.update({ where: { id: ajuste.id }, data: { anulado: true } });
    const restantes = activo.ajustes.filter((a) => a.id !== ajuste.id);
    const valorLibros = resumenValor(activo, activo.depreciaciones, restantes).valorLibros;
    const estado = estadoSegunValor(activo, valorLibros, activo.categoria?.depreciable !== false && num(activo.vidaUtilMeses) > 0);
    if (estado !== activo.estado) await tx.activos_fijos.update({ where: { id: activo.id }, data: { estado } });
    return { ajusteId: ajuste.id, reverso: reverso ? { id: reverso.id, numero: reverso.numero } : null };
  });
}

// ─── Traslados ───────────────────────────────────────────────────────

async function registrarTraslado({
  db = prisma, empresaId, activoId, fecha, ubicacionNueva, responsableNuevo, motivo, usuarioId = null,
}) {
  const fechaMov = fechaSoloDia(fecha);
  if (!fechaMov) throw new Error('La fecha del traslado es obligatoria');
  const activo = await db.activos_fijos.findFirst({ where: { id: Number(activoId), empresaId } });
  if (!activo) throw new Error('Activo fijo no encontrado');
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo está dado de baja');
  const limpiar = (v) => (v == null ? null : String(v).trim().slice(0, 150) || null);
  const ubicacion = ubicacionNueva === undefined ? activo.ubicacion : limpiar(ubicacionNueva);
  const responsable = responsableNuevo === undefined ? activo.responsable : limpiar(responsableNuevo);
  if (ubicacion === activo.ubicacion && responsable === activo.responsable) {
    throw new Error('Indique una nueva ubicación o un nuevo responsable');
  }
  return db.$transaction(async (tx) => {
    const movimiento = await tx.activos_fijos_movimientos.create({
      data: {
        empresaId, activoFijoId: activo.id, fecha: fechaMov,
        ubicacionAnterior: activo.ubicacion, ubicacionNueva: ubicacion,
        responsableAnterior: activo.responsable, responsableNuevo: responsable,
        motivo: motivo ? String(motivo).trim().slice(0, 500) : null, usuarioId,
      },
    });
    await tx.activos_fijos.update({ where: { id: activo.id }, data: { ubicacion, responsable } });
    return movimiento;
  });
}

// ─── Reporte tributario de depreciación ──────────────────────────────

/**
 * Depreciación deducible vs no deducible del año, como apoyo para la
 * conciliación tributaria del Formulario 101:
 *  - Límite mensual deducible = costo tributario (costo + mejoras) / vida útil
 *    tributaria en meses (art. 28 RLRTI; por defecto la vida contable).
 *  - La depreciación del mayor valor por revaluación no es deducible: se
 *    separa en proporción revaluación / costo total.
 *  - El deterioro del año no es deducible mientras no se realice (venta o
 *    baja); sus reversiones se informan como ingreso no gravado.
 * Las diferencias son temporarias (pueden originar impuesto diferido); el
 * contador decide su tratamiento.
 */
async function reporteTributarioDepreciacion({ db = prisma, empresaId, anio }) {
  const prefijo = `${anio}-`;
  const activos = await db.activos_fijos.findMany({
    where: { empresaId },
    include: { categoria: true, depreciaciones: { where: { anulada: false } }, ajustes: { where: { anulado: false } } },
    orderBy: { codigo: 'asc' },
  });
  const filas = [];
  for (const a of activos) {
    const depsAnio = a.depreciaciones.filter((d) => d.periodo.startsWith(prefijo));
    const ajustesAnio = a.ajustes.filter((x) => x.periodo.startsWith(prefijo));
    const deterioroAnio = round2(ajustesAnio.filter((x) => x.tipo === 'DETERIORO').reduce((s, x) => s + num(x.valor), 0));
    const reversionAnio = round2(ajustesAnio.filter((x) => x.tipo === 'REVERSION_DETERIORO').reduce((s, x) => s + num(x.valor), 0));
    if (!depsAnio.length && !deterioroAnio && !reversionAnio) continue;

    const valor = resumenValor(a, a.depreciaciones, a.ajustes);
    const anios = num(a.categoria?.vidaUtilTributariaAnios) || num(a.categoria?.vidaUtilAnios);
    const mesesTributarios = Math.round(anios * 12);
    const limiteMensual = mesesTributarios > 0 ? valor.costoTributario / mesesTributarios : 0;
    const proporcionReval = valor.revaluacion > 0 && valor.costoTotal > 0 ? valor.revaluacion / valor.costoTotal : 0;

    let contable = 0;
    let revaluacion = 0;
    let deducible = 0;
    for (const d of depsAnio) {
      const v = num(d.valor);
      const reval = v * proporcionReval;
      contable += v;
      revaluacion += reval;
      deducible += Math.min(v - reval, limiteMensual || Infinity);
    }
    contable = round2(contable);
    revaluacion = round2(revaluacion);
    deducible = round2(deducible);
    filas.push({
      activoFijoId: a.id, codigo: a.codigo, nombre: a.nombre, categoria: a.categoria?.nombre, estado: a.estado,
      meses: depsAnio.length,
      vidaUtilContableMeses: a.vidaUtilMeses,
      vidaUtilTributariaMeses: mesesTributarios || null,
      costoTributario: valor.costoTributario,
      depreciacionContable: contable,
      depreciacionDeducible: deducible,
      noDeducibleRevaluacion: revaluacion,
      noDeducibleExcesoLimite: round2(contable - revaluacion - deducible),
      deterioroNoDeducible: deterioroAnio,
      reversionDeterioro: reversionAnio,
    });
  }
  const sum = (k) => round2(filas.reduce((s, f) => s + f[k], 0));
  const totales = {
    depreciacionContable: sum('depreciacionContable'),
    depreciacionDeducible: sum('depreciacionDeducible'),
    noDeducibleRevaluacion: sum('noDeducibleRevaluacion'),
    noDeducibleExcesoLimite: sum('noDeducibleExcesoLimite'),
    deterioroNoDeducible: sum('deterioroNoDeducible'),
    reversionDeterioro: sum('reversionDeterioro'),
  };
  totales.totalNoDeducible = round2(totales.noDeducibleRevaluacion + totales.noDeducibleExcesoLimite + totales.deterioroNoDeducible);
  return { anio, filas, totales };
}

module.exports = {
  superavitRevaluacion,
  baseFacturaPorTarifa,
  TARIFAS_IVA_VENTA,
  ESTADOS_VIGENTES,
  TIPOS_AJUSTE,
  ETIQUETA_AJUSTE,
  resumenValor,
  ajustesVigentes,
  vidaRestanteActual,
  registrarAjuste,
  anularAjuste,
  registrarTraslado,
  reporteTributarioDepreciacion,
  ORIGENES_ALTA,
  CATEGORIAS_PREDETERMINADAS,
  round2,
  esPeriodoValido,
  periodoDeFecha,
  siguientePeriodo,
  anteriorPeriodo,
  fechaFinPeriodo,
  fechaSoloDia,
  vidaUtilMesesDesdeAnios,
  baseDepreciable,
  acumuladaActual,
  valorEnLibros,
  siguientePeriodoActivo,
  calcularDepreciacionPeriodo,
  proyectarDepreciacion,
  calcularBaja,
  agruparLineasDepreciacion,
  detectarPlan,
  crearCategoriasPredeterminadas,
  cuentasResultadoBajaSugeridas,
  validarPeriodoAbierto,
  obtenerCuenta,
  siguienteCodigoActivo,
  crearAsientoAlta,
  generarDepreciacionPeriodo,
  ultimoPeriodoDepreciado,
  anularDepreciacionPeriodo,
  registrarBaja,
};
