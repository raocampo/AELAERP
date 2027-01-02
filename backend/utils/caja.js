const prisma = require('../config/prisma');
const { asegurarConfiguracionSistemaEmpresa } = require('./configuracionSistema');
const { diaCalendarioEC } = require('./fechas');
const { cajaFisicaDelRequest, leerCajaId, avisarCajaCerrada } = require('./contextoCaja');

const TIPOS_INGRESO = new Set(['APERTURA', 'INGRESO', 'VENTA_FACTURA', 'VENTA_NOTA']);
const TIPOS_EGRESO = new Set(['EGRESO', 'ANULACION_FACTURA', 'ANULACION_NOTA']);

// Antes usaba fecha.setHours(0,0,0,0), que redondea a medianoche en la zona
// horaria del PROCESO (Railway corre en UTC) — cuando el llamador no pasa
// una fecha explícita (el caso normal: "la caja de ahora mismo"), después de
// ~19:00 hora Ecuador el servidor ya está en el día siguiente en UTC, y se
// abría/buscaba la caja de mañana en vez de la de hoy.
//
// fechaOperacion es un campo "solo-fecha" (igual que fechaEmision en otras
// tablas): se guarda como medianoche UTC EXACTA representando el día
// calendario, sin componente de hora real — así están todas las filas ya
// existentes. Por eso acá se corrige SOLO a qué día calendario corresponde
// (con diaCalendarioEC, que sí resuelve bien la hora Ecuador), pero se sigue
// guardando en el mismo formato medianoche-UTC de siempre — usar
// inicioDiaEC() en vez de esto rompería la comparación con filas viejas
// (quedarían 5 horas desalineadas).
//
// Idempotente a propósito: si `valor` ya es una medianoche UTC exacta (ya
// pasó por esta misma función antes), se devuelve tal cual en vez de
// reinterpretarla en hora Ecuador — aplicar diaCalendarioEC() dos veces
// sobre el mismo Date movería el día uno hacia atrás.
function normalizarFechaOperacion(valor = new Date()) {
  if (valor instanceof Date && valor.getTime() === new Date(valor).setUTCHours(0, 0, 0, 0)) {
    return valor;
  }
  return new Date(`${diaCalendarioEC(valor)}T00:00:00.000Z`);
}

// ─── Sucursales fase 2 (2026-12-21): caja diaria por caja física ──────────
// Con el módulo de sucursales activo, cada caja física (tabla `cajas`) tiene
// su propia caja diaria. La caja se toma de:
//   1. `cajaFisicaId` explícito (p. ej. el tablero cierra otra caja);
//   2. la cabecera X-Caja-Id del navegador (utils/contextoCaja.js);
//   3. si no viene o no es válida, la primera caja activa de la empresa.
// Sin el módulo, siempre null: una caja general por empresa y día, como antes.
const INCLUDE_CAJA_FISICA = { puntoEmision: { include: { sucursal: true } } };

function nombreCajaFisica(caja) {
  if (!caja) return null;
  const sucursal = caja.puntoEmision?.sucursal?.nombre;
  return (sucursal ? `${sucursal} · ${caja.nombre}` : caja.nombre).slice(0, 80);
}

/**
 * Caja física en la que se registra (o null = caja general).
 * cajaFisicaId: undefined → la del request; número → esa (si es válida).
 */
async function resolverCajaFisica({ tx = prisma, empresaId, config = null, cajaFisicaId } = {}) {
  const cfg = config || await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  if (!cfg?.sucursalesHabilitado) return null;
  const pedido = cajaFisicaId === undefined ? cajaFisicaDelRequest() : leerCajaId(cajaFisicaId);
  if (pedido) {
    const caja = await tx.cajas.findFirst({ where: { id: pedido, empresaId, activo: true }, include: INCLUDE_CAJA_FISICA });
    if (caja) return caja;
  }
  return tx.cajas.findFirst({
    where: { empresaId, activo: true, puntoEmision: { activo: true } },
    include: INCLUDE_CAJA_FISICA,
    orderBy: [{ puntoEmisionId: 'asc' }, { id: 'asc' }],
  });
}

async function obtenerOCrearCajaDelDia({ tx = prisma, empresaId, fecha = new Date(), nombreCaja = null, cajaFisicaId }) {
  const fechaOperacion = normalizarFechaOperacion(fecha);
  const config = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  if (!config?.cajaDiariaHabilitada) return null;

  const cajaFisica = await resolverCajaFisica({ tx, empresaId, config, cajaFisicaId });
  const where = { empresaId, fechaOperacion, cajaFisicaId: cajaFisica?.id ?? null };

  const existente = await tx.cajas_diarias.findFirst({ where });
  if (existente) return existente;

  try {
    return await tx.cajas_diarias.create({
      data: {
        ...where,
        nombreCaja: nombreCajaFisica(cajaFisica) || nombreCaja || config.cajaNombre || 'Caja General',
        aperturaRegistrada: false,
        montoApertura: 0,
      },
    });
  } catch (err) {
    // Dos ventas simultáneas pueden crear la misma caja del día: la segunda
    // choca con el índice único y usa la que creó la primera.
    if (err?.code === 'P2002') {
      const otra = await tx.cajas_diarias.findFirst({ where });
      if (otra) return otra;
    }
    throw err;
  }
}

async function registrarMovimientoCaja({
  tx = prisma,
  empresaId,
  usuarioId = null,
  fecha = new Date(),
  tipo,
  monto,
  descripcion = null,
  referencia = null,
  categoria = null,
  origenId = null,
  metadata = null,
  esEfectivo = true,
  cajaFisicaId,
}) {
  const config = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  if (!config?.cajaDiariaHabilitada) return null;

  const montoNum = Number(monto || 0);
  if (!tipo || montoNum <= 0) return null;

  const caja = await obtenerOCrearCajaDelDia({ tx, empresaId, fecha, nombreCaja: config.cajaNombre, cajaFisicaId });
  if (!caja) return null;

  // Una caja cerrada no admite movimientos. El bloqueo compartido espera a un
  // cierre que esté en curso. Lo que no es efectivo no entra al arqueo: la
  // operación sigue y no se anota en la caja cerrada.
  const [fila] = await tx.$queryRaw`SELECT estado FROM cajas_diarias WHERE id = ${caja.id} FOR SHARE`;
  if (fila?.estado === 'CERRADA') {
    if (esEfectivo === false) return null;
    const mensaje = `La caja del ${caja.fechaOperacion.toISOString().slice(0, 10).split('-').reverse().join('/')} ya está cerrada: no admite más movimientos en efectivo.`;
    avisarCajaCerrada(mensaje);
    throw Object.assign(new Error(mensaje), { status: 400 });
  }

  return tx.caja_movimientos.create({
    data: {
      cajaId: caja.id,
      empresaId,
      usuarioId: usuarioId ? parseInt(usuarioId, 10) : null,
      tipo,
      // La columna admite 30 caracteres; hay formas de pago con nombre más largo.
      categoria: categoria === 'Otros con utilización del sistema financiero'
        ? 'Otros (sistema financiero)'
        : (categoria ? String(categoria).slice(0, 30) : categoria),
      monto: montoNum,
      esEfectivo,
      descripcion,
      referencia,
      origenId: origenId ? parseInt(origenId, 10) : null,
      metadata,
    },
  });
}

function calcularResumenDesdeMovimientos(caja, movimientos = []) {
  const montoApertura = Number(caja?.montoApertura || 0);
  let ingresosManuales = 0;
  let egresosManuales = 0;
  let ventasFacturas = 0;
  let ventasNotas = 0;
  // Ventas en efectivo: subconjunto de ventasFacturas/ventasNotas que sí
  // entró físicamente a la caja — es lo único que corresponde sumar al
  // "efectivo esperado" del cuadre de cierre. Transferencia/tarjeta/app
  // nunca tocan la caja física, aunque sí cuentan como venta del día.
  let ventasFacturasEfectivo = 0;
  let ventasNotasEfectivo = 0;

  movimientos.forEach((mov) => {
    const monto = Number(mov.monto || 0);
    const esEfectivo = mov.esEfectivo !== false;
    if (mov.tipo === 'INGRESO') ingresosManuales += monto;
    if (mov.tipo === 'EGRESO') egresosManuales += monto;
    if (mov.tipo === 'VENTA_FACTURA') {
      ventasFacturas += monto;
      if (esEfectivo) ventasFacturasEfectivo += monto;
    }
    if (mov.tipo === 'VENTA_NOTA') {
      ventasNotas += monto;
      if (esEfectivo) ventasNotasEfectivo += monto;
    }
    if (mov.tipo === 'ANULACION_FACTURA') {
      ventasFacturas -= monto;
      if (esEfectivo) ventasFacturasEfectivo -= monto;
    }
    if (mov.tipo === 'ANULACION_NOTA') {
      ventasNotas -= monto;
      if (esEfectivo) ventasNotasEfectivo -= monto;
    }
  });

  const totalVentas = ventasFacturas + ventasNotas;
  const totalVentasEfectivo = ventasFacturasEfectivo + ventasNotasEfectivo;
  const totalEsperado = montoApertura + ingresosManuales + totalVentasEfectivo - egresosManuales;
  const montoCierreReal = caja?.montoCierreReal === null || caja?.montoCierreReal === undefined
    ? null
    : Number(caja.montoCierreReal);

  return {
    montoApertura,
    ingresosManuales: Number(ingresosManuales.toFixed(2)),
    egresosManuales: Number(egresosManuales.toFixed(2)),
    ventasFacturas: Number(ventasFacturas.toFixed(2)),
    ventasNotas: Number(ventasNotas.toFixed(2)),
    totalVentas: Number(totalVentas.toFixed(2)),
    totalEsperado: Number(totalEsperado.toFixed(2)),
    montoCierreReal,
    diferenciaCierre: montoCierreReal === null ? null : Number((montoCierreReal - totalEsperado).toFixed(2)),
    cantidadMovimientos: movimientos.length,
  };
}

async function obtenerCajaConResumen({ tx = prisma, empresaId, fecha = new Date(), cajaFisicaId }) {
  const caja = await obtenerOCrearCajaDelDia({ tx, empresaId, fecha, cajaFisicaId });
  if (!caja) return null;

  const movimientos = await tx.caja_movimientos.findMany({
    where: { cajaId: caja.id },
    include: {
      usuario: {
        select: { id: true, nombre: true, username: true },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const resumen = calcularResumenDesdeMovimientos(caja, movimientos);
  return { caja, movimientos, resumen };
}

/** Caja diaria por su id (el tablero cierra cualquier caja del día, incluida la general). */
async function obtenerCajaDiariaPorId({ tx = prisma, empresaId, id }) {
  const caja = await tx.cajas_diarias.findFirst({ where: { id: Number(id), empresaId } });
  if (!caja) return null;
  const movimientos = await tx.caja_movimientos.findMany({
    where: { cajaId: caja.id },
    include: { usuario: { select: { id: true, nombre: true, username: true } } },
    orderBy: { createdAt: 'asc' },
  });
  return { caja, movimientos, resumen: calcularResumenDesdeMovimientos(caja, movimientos) };
}

/**
 * Tablero del día: todas las cajas de la empresa en una fecha, con su
 * resumen. Incluye las cajas físicas activas que aún no tienen movimientos
 * (estado SIN_MOVIMIENTOS, sin crear su fila). No crea nada.
 */
async function tableroCajasDelDia({ tx = prisma, empresaId, fecha = new Date() }) {
  const config = await asegurarConfiguracionSistemaEmpresa(empresaId, tx);
  if (!config?.cajaDiariaHabilitada) return null;
  const fechaOperacion = normalizarFechaOperacion(fecha);
  const usuario = { select: { id: true, nombre: true, username: true } };

  const diarias = await tx.cajas_diarias.findMany({
    where: { empresaId, fechaOperacion },
    include: {
      cajaFisica: { include: INCLUDE_CAJA_FISICA },
      movimientos: { select: { tipo: true, monto: true, esEfectivo: true } },
      usuarioApertura: usuario,
      usuarioCierre: usuario,
    },
    orderBy: { id: 'asc' },
  });
  const fisicas = config.sucursalesHabilitado
    ? await tx.cajas.findMany({
      where: { empresaId, activo: true, puntoEmision: { activo: true } },
      include: INCLUDE_CAJA_FISICA,
      orderBy: [{ puntoEmisionId: 'asc' }, { id: 'asc' }],
    })
    : [];

  const cajas = diarias.map((d) => ({
    id: d.id,
    cajaFisicaId: d.cajaFisicaId,
    nombre: d.cajaFisica ? nombreCajaFisica(d.cajaFisica) : d.nombreCaja,
    sucursal: d.cajaFisica?.puntoEmision?.sucursal?.nombre || null,
    estado: d.estado,
    aperturaRegistrada: d.aperturaRegistrada,
    usuarioApertura: d.usuarioApertura,
    usuarioCierre: d.usuarioCierre,
    closedAt: d.closedAt,
    resumen: calcularResumenDesdeMovimientos(d, d.movimientos),
  }));
  const conFila = new Set(diarias.map((d) => d.cajaFisicaId).filter(Boolean));
  for (const f of fisicas) {
    if (conFila.has(f.id)) continue;
    cajas.push({
      id: null,
      cajaFisicaId: f.id,
      nombre: nombreCajaFisica(f),
      sucursal: f.puntoEmision?.sucursal?.nombre || null,
      estado: 'SIN_MOVIMIENTOS',
      aperturaRegistrada: false,
      resumen: calcularResumenDesdeMovimientos({ montoApertura: 0 }, []),
    });
  }

  const sumar = (campo) => Number(cajas.reduce((s, c) => s + Number(c.resumen[campo] || 0), 0).toFixed(2));
  return {
    fecha: fechaOperacion,
    porCaja: Boolean(config.sucursalesHabilitado),
    cajas,
    totales: {
      totalVentas: sumar('totalVentas'),
      totalEsperado: sumar('totalEsperado'),
      ingresosManuales: sumar('ingresosManuales'),
      egresosManuales: sumar('egresosManuales'),
      abiertas: cajas.filter((c) => c.estado === 'ABIERTA').length,
      cerradas: cajas.filter((c) => c.estado === 'CERRADA').length,
    },
  };
}

module.exports = {
  TIPOS_INGRESO,
  TIPOS_EGRESO,
  normalizarFechaOperacion,
  nombreCajaFisica,
  resolverCajaFisica,
  obtenerOCrearCajaDelDia,
  obtenerCajaDiariaPorId,
  tableroCajasDelDia,
  registrarMovimientoCaja,
  calcularResumenDesdeMovimientos,
  obtenerCajaConResumen,
};
