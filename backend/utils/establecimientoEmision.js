// ====================================
// ESTABLECIMIENTO EMISOR DE CADA COMPROBANTE (2026-12-22)
// ====================================
// configuracion_sri guarda UN establecimiento, punto de emisión y dirección
// (los «por defecto»). Con Sucursales, cada comprobante sale del punto de la
// caja elegida (002-001, 001-002…), así que el XML debe llevar en
// infoTributaria ese estab/ptoEmi —los mismos de la clave de acceso y del
// número— y en dirEstablecimiento la dirección de ESA sucursal.
//
// Antes, los generadores de XML recibían la config tal cual: una factura
// 002-001-000000001 llevaba <estab>001</estab><ptoEmi>001</ptoEmi> y la
// dirección de la matriz (XML incoherente con su clave de acceso).
//
// configEmision() devuelve una COPIA de la config con:
//   • establecimiento y puntoEmision del documento;
//   • dirEstablecimiento = dirección de la sucursal de ese establecimiento;
//     si no tiene, la de configuracion_sri cuando es su mismo establecimiento,
//     o null en otro caso (el XML cae a dirMatriz y el RIDE no imprime
//     «Dir. Sucursal» equivocada).

const pad3 = (v, defecto = '001') => String(v || defecto).replace(/\D/g, '').padStart(3, '0').slice(-3);

/** Dirección registrada de la sucursal con ese código de establecimiento. */
async function direccionDeEstablecimiento(db, empresaId, establecimiento) {
  if (!db?.sucursales || !empresaId) return null;
  const suc = await db.sucursales.findFirst({
    where: { empresaId, establecimiento: pad3(establecimiento) },
    select: { direccion: true },
  });
  const dir = String(suc?.direccion || '').trim();
  return dir || null;
}

/**
 * Config SRI para emitir (o imprimir) un documento de `establecimiento`-
 * `puntoEmision`. Nunca lanza: si no se puede consultar la sucursal, usa la
 * dirección por defecto solo cuando el establecimiento es el de la config.
 */
async function configEmision(config, { empresaId, establecimiento, puntoEmision, db } = {}) {
  if (!config) return config;
  const estabConfig = pad3(config.establecimiento);
  const estab = pad3(establecimiento || config.establecimiento);
  const pto = pad3(puntoEmision || config.puntoEmision);
  let dir = null;
  try {
    const cliente = db || require('../config/prisma');
    dir = await direccionDeEstablecimiento(cliente, empresaId ?? config.empresaId, estab);
  } catch (err) {
    console.warn('[establecimientoEmision] No se pudo leer la sucursal:', err.message);
  }
  const propio = estab === estabConfig;
  return {
    ...config,
    establecimiento: estab,
    puntoEmision: pto,
    dirEstablecimiento: dir || (propio ? (config.dirEstablecimiento || null) : null),
  };
}

/**
 * numEstabRuc del ATS: NÚMERO de establecimientos del contribuyente inscritos
 * en el RUC (ficha técnica del ATS), 3 dígitos — no el código del principal.
 * = el mayor entre las sucursales activas registradas, los establecimientos
 * que reportan ventas en el período y 1.
 */
async function numeroEstablecimientos(db, empresaId, codigosConVentas = []) {
  let activas = 0;
  try {
    if (db?.sucursales) activas = await db.sucursales.count({ where: { empresaId, activo: true } });
  } catch (err) {
    console.warn('[establecimientoEmision] No se pudieron contar las sucursales:', err.message);
  }
  const distintos = new Set(codigosConVentas.map((c) => pad3(c))).size;
  return String(Math.max(activas, distintos, 1)).padStart(3, '0');
}

// ── Punto de emisión de cada documento (2026-12-22) ──────────────────────
// Prioridad:
//   1. el que viene en el pedido (selector «Caja:» del POS y los formularios);
//   2. con el módulo de sucursales activo, el de la caja física del navegador
//      (cabecera X-Caja-Id, ver utils/contextoCaja.js): así trade-in, cobros
//      del taller o del restaurante y cualquier formulario sin selector emiten
//      desde la sucursal donde se trabaja;
//   3. el de configuracion_sri (empresas sin sucursales, app móvil, API).

class ErrorPuntoEmision extends Error {
  constructor(mensaje) { super(mensaje); this.status = 400; }
}

async function sucursalesActivas(db, empresaId) {
  if (!db?.configuracion_sistema || !empresaId) return false;
  const sis = await db.configuracion_sistema.findUnique({ where: { empresaId }, select: { sucursalesHabilitado: true } });
  return Boolean(sis?.sucursalesHabilitado);
}

/**
 * { establecimiento, puntoEmision, origen: 'pedido'|'caja'|'configuracion' }.
 * validar: con sucursales activas, rechaza (ErrorPuntoEmision, 400) un punto
 * pedido que no esté registrado o esté inactivo — no se puede emitir desde un
 * establecimiento que la empresa no abrió. Los cobros del POS (que pueden
 * llegar de la cola sin conexión) no validan.
 */
async function resolverPuntoEmision({ db, empresaId, config, establecimiento, puntoEmision, validar = false } = {}) {
  const cliente = db || require('../config/prisma');
  const estabConfig = pad3(config?.establecimiento);
  const ptoConfig = pad3(config?.puntoEmision);

  if (establecimiento || puntoEmision) {
    const estab = pad3(establecimiento || estabConfig);
    const pto = pad3(puntoEmision || ptoConfig);
    const esElDeConfig = estab === estabConfig && pto === ptoConfig;
    if (validar && !esElDeConfig && cliente?.puntos_emision && await sucursalesActivas(cliente, empresaId)) {
      const punto = await cliente.puntos_emision.findFirst({
        where: { empresaId, establecimiento: estab, puntoEmision: pto },
        select: { activo: true },
      });
      if (!punto) throw new ErrorPuntoEmision(`El punto de emisión ${estab}-${pto} no está registrado en Sucursales.`);
      if (punto.activo === false) throw new ErrorPuntoEmision(`El punto de emisión ${estab}-${pto} está inactivo.`);
    }
    return { establecimiento: estab, puntoEmision: pto, origen: 'pedido' };
  }

  try {
    const { cajaFisicaDelRequest } = require('./contextoCaja');
    const cajaId = cajaFisicaDelRequest();
    if (cajaId && cliente?.cajas && await sucursalesActivas(cliente, empresaId)) {
      const caja = await cliente.cajas.findFirst({
        where: { id: cajaId, empresaId, activo: true },
        select: { puntoEmision: { select: { establecimiento: true, puntoEmision: true, activo: true } } },
      });
      const p = caja?.puntoEmision;
      if (p && p.activo !== false) {
        return { establecimiento: pad3(p.establecimiento), puntoEmision: pad3(p.puntoEmision), origen: 'caja' };
      }
    }
  } catch (err) {
    console.warn('[establecimientoEmision] No se pudo leer la caja del navegador:', err.message);
  }
  return { establecimiento: estabConfig, puntoEmision: ptoConfig, origen: 'configuracion' };
}

module.exports = {
  configEmision, direccionDeEstablecimiento, numeroEstablecimientos, pad3,
  resolverPuntoEmision, ErrorPuntoEmision,
};
