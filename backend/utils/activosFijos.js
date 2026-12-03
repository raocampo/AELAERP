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

function valorEnLibros(activo, depreciaciones = []) {
  return round2(num(activo.costoAdquisicion) - acumuladaActual(activo, depreciaciones));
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
function calcularDepreciacionPeriodo(activo, depreciaciones, periodo, { depreciable = true } = {}) {
  const acumuladaPrev = acumuladaActual(activo, depreciaciones);
  const costo = num(activo.costoAdquisicion);
  const base = baseDepreciable(activo);
  const sinCambio = (estado, extra = {}) => ({
    estado, valor: 0, acumulada: acumuladaPrev, valorLibros: round2(costo - acumuladaPrev), ...extra,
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
  if (periodo > esperado) {
    const restante = round2(base - acumuladaPrev);
    if (restante <= 0) return sinCambio('TOTALMENTE_DEPRECIADO');
    return sinCambio('PENDIENTE_ANTERIOR', { periodoEsperado: esperado });
  }

  const restante = round2(base - acumuladaPrev);
  if (restante <= 0) return sinCambio('TOTALMENTE_DEPRECIADO');

  const n = Number(activo.vidaUtilMeses);
  const cuotaExacta = base / n;
  // Meses ya consumidos: los equivalentes a la acumulada inicial más los
  // registrados en AELA. Para un activo nuevo es exactamente vigentes.length.
  const mesesPrevios = Math.round(num(activo.depreciacionAcumuladaInicial) / cuotaExacta) + vigentes.length;
  const k = mesesPrevios + 1;

  let valor = k >= n
    ? restante
    : round2(acumuladaTeorica(base, n, k) - acumuladaTeorica(base, n, k - 1));
  valor = Math.min(valor, restante);
  if (valor <= 0) return sinCambio('TOTALMENTE_DEPRECIADO');

  const acumulada = round2(acumuladaPrev + valor);
  return { estado: 'DEPRECIAR', valor, acumulada, valorLibros: round2(costo - acumulada), periodoEsperado: esperado };
}

/**
 * Tabla de depreciación proyectada desde el próximo período del activo hasta
 * completar la base depreciable (máximo 600 meses).
 */
function proyectarDepreciacion(activo, depreciaciones = [], { depreciable = true } = {}) {
  const filas = [];
  if (!depreciable || num(activo.vidaUtilMeses) <= 0 || !ESTADOS_VIGENTES.includes(activo.estado)) return filas;
  const simuladas = depreciacionesVigentes(depreciaciones).map((d) => ({ periodo: d.periodo, valor: num(d.valor) }));
  let periodo = siguientePeriodoActivo(activo, simuladas);
  for (let i = 0; i < 600; i++) {
    const r = calcularDepreciacionPeriodo(activo, simuladas, periodo, { depreciable });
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
 *   Debe  Contrapartida del cobro (valorVenta, solo venta)
 *   Haber Activo (costo)
 *   Diferencia → Haber ganancia / Debe pérdida
 */
function calcularBaja({ costo, acumulada, valorVenta = 0 }) {
  const c = round2(costo);
  const a = round2(acumulada);
  const v = round2(valorVenta);
  const valorLibros = round2(c - a);
  const resultado = round2(v - valorLibros); // > 0 ganancia, < 0 pérdida
  return {
    costo: c,
    acumulada: a,
    valorVenta: v,
    valorLibros,
    ganancia: resultado > 0 ? resultado : 0,
    perdida: resultado < 0 ? round2(-resultado) : 0,
  };
}

// Agrupa los ítems de depreciación del período por par de cuentas
// (gasto, depreciación acumulada) para el asiento único del mes.
function agruparLineasDepreciacion(items) {
  const mapa = new Map();
  for (const it of items) {
    const clave = `${it.cuentaGastoDepId}|${it.cuentaDepAcumuladaId}`;
    const actual = mapa.get(clave) || {
      cuentaGastoDepId: it.cuentaGastoDepId,
      cuentaDepAcumuladaId: it.cuentaDepAcumuladaId,
      categorias: new Set(),
      valor: 0,
    };
    actual.valor = round2(actual.valor + num(it.valor));
    if (it.categoriaNombre) actual.categorias.add(it.categoriaNombre);
    mapa.set(clave, actual);
  }
  return [...mapa.values()].map((g) => ({ ...g, categorias: [...g.categorias] }));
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
const CUENTAS_RESULTADO_BAJA = {
  base: { ganancia: ['4.1.02.001', 'Otros Ingresos Operacionales'], perdida: ['5.1.03.002', 'Perdida en Baja de Activos Fijos'] },
  supercias: { ganancia: '4305', perdida: '520228' },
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

async function crearCategoriasPredeterminadas({ db = prisma, empresaId }) {
  const plan = await detectarPlan(db, empresaId);
  const existentes = await db.activos_fijos_categorias.findMany({ where: { empresaId }, select: { codigo: true } });
  const ocupados = new Set(existentes.map((c) => c.codigo));

  const gasto = plan === 'supercias'
    ? await buscarOCrearCuenta(db, empresaId, CUENTA_GASTO_DEP.supercias, null, { crear: false })
    : await buscarOCrearCuenta(db, empresaId, ...CUENTA_GASTO_DEP.base, { tipo: 'GASTO', naturaleza: 'DEBITO' });
  const depAcumSupercias = plan === 'supercias'
    ? await buscarOCrearCuenta(db, empresaId, CUENTA_DEP_ACUM_SUPERCIAS, null, { crear: false })
    : null;

  const creadas = [];
  for (const def of CATEGORIAS_PREDETERMINADAS) {
    if (ocupados.has(def.codigo)) continue;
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
      },
    }));
  }
  return { plan, creadas };
}

async function cuentasResultadoBajaSugeridas({ db = prisma, empresaId }) {
  const plan = await detectarPlan(db, empresaId);
  if (plan === 'supercias') {
    const [ganancia, perdida] = await Promise.all([
      buscarOCrearCuenta(db, empresaId, CUENTAS_RESULTADO_BAJA.supercias.ganancia, null, { crear: false }),
      buscarOCrearCuenta(db, empresaId, CUENTAS_RESULTADO_BAJA.supercias.perdida, null, { crear: false }),
    ]);
    return { ganancia, perdida };
  }
  const [ganancia, perdida] = await Promise.all([
    buscarOCrearCuenta(db, empresaId, ...CUENTAS_RESULTADO_BAJA.base.ganancia, { tipo: 'INGRESO', naturaleza: 'CREDITO', crear: false }),
    buscarOCrearCuenta(db, empresaId, ...CUENTAS_RESULTADO_BAJA.base.perdida, { tipo: 'GASTO', naturaleza: 'DEBITO', crear: false }),
  ]);
  return { ganancia, perdida };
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
    include: { categoria: true, depreciaciones: { where: { anulada: false } } },
    orderBy: { codigo: 'asc' },
  });

  const items = [];
  const omitidos = [];
  for (const a of activos) {
    const r = calcularDepreciacionPeriodo(a, a.depreciaciones, periodo, { depreciable: a.categoria?.depreciable !== false });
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

    const grupos = agruparLineasDepreciacion(items);
    const detalles = [];
    for (const g of grupos) {
      const etiqueta = g.categorias.join(', ');
      detalles.push({ cuentaId: g.cuentaGastoDepId, descripcion: `Depreciación ${periodo} — ${etiqueta}`, debe: g.valor, haber: 0 });
      detalles.push({ cuentaId: g.cuentaDepAcumuladaId, descripcion: `Depreciación acumulada ${periodo} — ${etiqueta}`, debe: 0, haber: g.valor });
    }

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
}) {
  if (!['BAJA', 'VENTA'].includes(tipo)) throw new Error('Tipo de baja inválido (BAJA o VENTA)');
  const fechaBaja = fechaSoloDia(fecha);
  if (!fechaBaja) throw new Error('La fecha de baja es obligatoria');
  if (!motivo || !String(motivo).trim()) throw new Error('El motivo es obligatorio');
  const venta = tipo === 'VENTA' ? round2(valorVenta) : 0;
  if (tipo === 'VENTA' && venta <= 0) throw new Error('El valor de venta debe ser mayor a cero');

  const activo = await db.activos_fijos.findFirst({
    where: { id: Number(activoId), empresaId },
    include: { categoria: true, depreciaciones: { where: { anulada: false } } },
  });
  if (!activo) throw new Error('Activo fijo no encontrado');
  if (!ESTADOS_VIGENTES.includes(activo.estado)) throw new Error('El activo ya fue dado de baja');
  if (fechaBaja < fechaSoloDia(activo.fechaAdquisicion)) throw new Error('La fecha de baja es anterior a la adquisición');
  const periodoBaja = periodoDeFecha(fechaBaja);
  const posteriores = activo.depreciaciones.filter((d) => d.periodo > periodoBaja);
  if (posteriores.length) throw new Error(`Hay depreciaciones registradas después de la fecha de baja (${posteriores.map((d) => d.periodo).join(', ')})`);

  const calc = calcularBaja({ costo: activo.costoAdquisicion, acumulada: acumuladaActual(activo, activo.depreciaciones), valorVenta: venta });
  await validarPeriodoAbierto(db, empresaId, fechaBaja);

  const cat = activo.categoria;
  const cuentaActivo = await obtenerCuenta(db, empresaId, cat.cuentaActivoId, `activo de la categoría ${cat.nombre}`);
  const detalles = [];
  if (calc.acumulada > 0) {
    const dep = await obtenerCuenta(db, empresaId, cat.cuentaDepAcumuladaId, `depreciación acumulada de la categoría ${cat.nombre}`);
    detalles.push({ cuentaId: dep.id, descripcion: `Depreciación acumulada ${activo.codigo}`, debe: calc.acumulada, haber: 0 });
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
        asientoBajaId: asiento.id,
      },
    });
    return { activo: actualizado, calculo: calc, asiento: { id: asiento.id, numero: asiento.numero } };
  });
}

module.exports = {
  ESTADOS_VIGENTES,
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
