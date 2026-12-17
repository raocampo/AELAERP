// ============================================================
//  Filtro del listado de compras y estado de cada compra frente a la
//  declaración (F104 / F101). Lo usan GET /api/compras y POST /api/compras/lote,
//  para que "seleccionar todas las del filtro" afecte exactamente las mismas
//  facturas que el contador ve en pantalla.
// ============================================================
const { CUTOFF_APROBACION_CEDULA, condicionComprasDeducibles } = require('./comprasFiscal');

const TIPOS_GASTO = [
  'SALUD', 'EDUCACION', 'ALIMENTACION', 'VIVIENDA', 'VESTIMENTA', 'TURISMO',
  'GASTOS_PERSONALES', 'GASTOS_PROFESIONALES', 'OTROS',
];

// Compra facturada a cédula, de después del corte y sin el check del contador.
function condicionPendienteContador() {
  return {
    receptorEsRuc: false,
    aprobadaPorContador: false,
    fechaEmision: { gte: CUTOFF_APROBACION_CEDULA },
  };
}

/**
 * where de Prisma para facturas_compra a partir de los filtros de la pantalla.
 *   query: { fechaDesde, fechaHasta, busqueda|proveedor, origenRegistro,
 *            pendienteRevisionCedula, tipoGasto, declaracion }
 *   declaracion: CUENTA | PENDIENTE | NO_CUENTA
 */
function construirWhereCompras(query = {}, empresaId, { tipoGastoDisponible = true } = {}) {
  const where = { empresaId };
  const y = [];

  const { fechaDesde, fechaHasta } = query;
  if (fechaDesde || fechaHasta) {
    const rango = {};
    if (fechaDesde) rango.gte = new Date(fechaDesde);
    if (fechaHasta) {
      const hasta = new Date(fechaHasta);
      hasta.setHours(23, 59, 59, 999);
      rango.lte = hasta;
    }
    y.push({ fechaEmision: rango });
  }

  const termino = String(query.proveedor || query.busqueda || '').trim();
  if (termino) {
    y.push({
      OR: [
        { razonSocialProveedor: { contains: termino, mode: 'insensitive' } },
        { identificacionProveedor: { contains: termino, mode: 'insensitive' } },
        { numeroFactura: { contains: termino, mode: 'insensitive' } },
      ],
    });
  }

  if (query.origenRegistro) where.origenRegistro = String(query.origenRegistro);

  // Facturadas a cédula que el contador todavía no revisó (las de antes del
  // corte ya cuentan solas y no aparecen aquí).
  if (query.pendienteRevisionCedula === 'true' || query.pendienteRevisionCedula === true) {
    y.push(condicionPendienteContador());
  }

  if (tipoGastoDisponible && query.tipoGasto) {
    where.tipoGasto = query.tipoGasto === 'SIN_CLASIFICAR' ? null : String(query.tipoGasto);
  }

  switch (query.declaracion) {
    case 'CUENTA':
      y.push({ anulada: false, esGastoPersonal: { not: true }, OR: condicionComprasDeducibles() });
      break;
    case 'PENDIENTE':
      y.push({ anulada: false, esGastoPersonal: { not: true }, ...condicionPendienteContador() });
      break;
    case 'NO_CUENTA':
      // Excluidas de forma definitiva; las que esperan el check van en PENDIENTE.
      y.push({ OR: [{ anulada: true }, { esGastoPersonal: true }] });
      break;
    default:
      break;
  }

  if (y.length) where.AND = y;
  return where;
}

/**
 * Estado de una compra frente a la declaración:
 *   ANULADA | GASTO_PERSONAL | PENDIENTE (falta el check del contador)
 *   | APROBADA (a cédula, aprobada por el contador) | CUENTA
 */
function estadoDeclaracionCompra(c) {
  if (c.anulada) return 'ANULADA';
  if (c.esGastoPersonal) return 'GASTO_PERSONAL';
  if (c.receptorEsRuc === false) {
    if (c.aprobadaPorContador) return 'APROBADA';
    if (new Date(c.fechaEmision) < CUTOFF_APROBACION_CEDULA) return 'CUENTA';
    return 'PENDIENTE';
  }
  return 'CUENTA';
}

const ACCIONES_LOTE = ['aprobar', 'quitarAprobacion', 'gastoPersonal', 'noGastoPersonal', 'tipoGasto'];

/**
 * Cambio a aplicar por una acción en lote. Devuelve { data, soloCedula } o
 * lanza Error con un mensaje para el usuario.
 */
function cambioLote(accion, valor) {
  switch (accion) {
    case 'aprobar': return { data: { aprobadaPorContador: true }, soloCedula: true };
    case 'quitarAprobacion': return { data: { aprobadaPorContador: false }, soloCedula: true };
    case 'gastoPersonal': return { data: { esGastoPersonal: true } };
    case 'noGastoPersonal': return { data: { esGastoPersonal: false, categoriaGastoPersonal: null } };
    case 'tipoGasto': {
      const v = String(valor || '').trim();
      if (v && !TIPOS_GASTO.includes(v)) throw new Error('Tipo de gasto no válido');
      return { data: { tipoGasto: v || null } };
    }
    default:
      throw new Error('Acción no válida');
  }
}

const MAX_LOTE = 5000;

/**
 * Aplica una acción en lote a las compras del where (nunca toca anuladas; aprobar
 * y quitar aprobación solo cambian facturas emitidas a cédula). La usan
 * POST /api/compras/lote y el asistente IA (utils/mcpAcciones.js).
 * Lanza Error con .status 400 si la acción no es válida o el lote es muy grande.
 */
async function aplicarCambioLote(db, where, accion, valor) {
  let cambio;
  try { cambio = cambioLote(accion, valor); } catch (e) { throw Object.assign(e, { status: 400 }); }
  const seleccionadas = await db.facturas_compra.count({ where });
  if (seleccionadas > MAX_LOTE) {
    throw Object.assign(new Error(`El filtro abarca ${seleccionadas} facturas; acótelo (máximo ${MAX_LOTE}).`), { status: 400 });
  }
  const whereCambio = { AND: [where, { anulada: false }, ...(cambio.soloCedula ? [{ receptorEsRuc: false }] : [])] };
  const resultado = await db.facturas_compra.updateMany({ where: whereCambio, data: cambio.data });
  const sinEfecto = seleccionadas - resultado.count;
  let mensaje = `${resultado.count} factura(s) actualizada(s)`;
  if (sinEfecto > 0) {
    mensaje += cambio.soloCedula
      ? `. ${sinEfecto} no requieren el check (facturadas al RUC de la empresa: ya cuentan) o están anuladas.`
      : `. ${sinEfecto} anulada(s) sin cambios.`;
  }
  return { cambio, seleccionadas, actualizadas: resultado.count, sinEfecto, mensaje };
}

module.exports = {
  TIPOS_GASTO,
  ACCIONES_LOTE,
  MAX_LOTE,
  aplicarCambioLote,
  construirWhereCompras,
  estadoDeclaracionCompra,
  cambioLote,
  condicionPendienteContador,
};
