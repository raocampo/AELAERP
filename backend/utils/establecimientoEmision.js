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

module.exports = { configEmision, direccionDeEstablecimiento, numeroEstablecimientos, pad3 };
