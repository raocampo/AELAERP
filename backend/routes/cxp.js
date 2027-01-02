/**
 * AELA — Cuentas por Pagar (CxP)
 * Subledger de pagos contra facturas de compra. El saldo pendiente se calcula
 * al vuelo (importeTotal - suma de pagos no anulados), sin columna
 * redundante. Requiere plan Medium o Pro.
 */
const express = require('express');
const prisma  = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloMediumOPro } = require('../middleware/edition');
const { requiereModulo } = require('../middleware/modulos');
const {
  crearAsientoPagoProveedor,
  crearAsientoReversoPagoProveedor,
  siguienteNumeroGenerico,
  round2,
} = require('../utils/contabilidad');
const { registrarChequeEmitido, liberarChequeDePago } = require('../utils/cheques');
const { parsearNotaCreditoRecibidaXml } = require('../utils/sri');
const { calcularSaldoCajaChica } = require('../utils/cajaChicaSaldo');

const { devolverEfectivo } = require('../utils/cajaEfectivo');
const { registrarMovimientoCaja } = require('../utils/caja');

const router = express.Router();
const { usarAnticipoProveedor, devolverAnticipoProveedor } = require('../utils/anticiposProveedor');
const { resolverVencimiento, diasVencidos, rangoAntiguedad } = require('../utils/vencimientoCompra');
const { rutaExportar } = require('../utils/rutasEstadoCuenta');

router.use(proteger);
// req.prisma solo se setea cuando resolverTenant resuelve un tenant por
// subdominio (SaaS) — en monoinstancia/cliente directo queda undefined.
router.use((req, _res, next) => { req.prisma = req.prisma || prisma; next(); });
router.use(soloMediumOPro);
router.use(requiereModulo('contabilidadHabilitada'));

function obtenerEmpresaId(req) {
  return req.empresa?.id ?? req.usuario?.empresaId ?? 1;
}

function parseIntSafe(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

const METODOS_VALIDOS = ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'app', 'caja_chica'];

async function obtenerPagadoPorCompra(db, empresaId, compraIds) {
  if (compraIds.length === 0) return new Map();
  const [agrupado, deContado] = await Promise.all([
    db.pagos_proveedor.groupBy({
      by: ['compraId'],
      where: { empresaId, compraId: { in: compraIds }, anulado: false },
      _sum: { monto: true },
    }),
    // Pagadas desde la caja al registrarlas: no tienen pago en esta pantalla,
    // pero tampoco se deben.
    db.facturas_compra.findMany({
      where: { empresaId, id: { in: compraIds }, egresoCajaRegistrado: true },
      select: { id: true, importeTotal: true },
    }),
  ]);
  const pagado = new Map(agrupado.map((g) => [g.compraId, round2(g._sum.monto || 0)]));
  for (const compra of deContado) {
    pagado.set(compra.id, Math.max(pagado.get(compra.id) || 0, round2(compra.importeTotal)));
  }
  return pagado;
}

// Notas de crédito RECIBIDAS de proveedores (docs_recibidos_otros tipo 04) que
// afectan una compra específica. No hay FK directa — se cruza por proveedor +
// número de documento original, extraído del XML de la propia NC
// (numDocModificado, formato EEE-PPP-SSSSSSSSS, igual al de numeroFactura).
// Las NC cuyo documento original no está registrado en el sistema (factura
// nunca importada) quedan sin efecto aquí — no hay con qué compra vincularlas.
async function obtenerNotasCreditoPorCompra(db, empresaId, compras) {
  if (compras.length === 0) return new Map();
  const ncs = await db.docs_recibidos_otros.findMany({
    where: { empresaId, tipoDocumento: '04' },
    select: { rucEmisor: true, importeTotal: true, xmlAutorizado: true },
  });
  if (ncs.length === 0) return new Map();

  const porDocumento = new Map(); // "ruc|numeroDoc" -> monto acumulado
  ncs.forEach((nc) => {
    const { numDocModificado } = parsearNotaCreditoRecibidaXml(nc.xmlAutorizado);
    if (!numDocModificado) return;
    const key = `${nc.rucEmisor}|${numDocModificado}`;
    porDocumento.set(key, round2((porDocumento.get(key) || 0) + parseFloat(nc.importeTotal || 0)));
  });

  const resultado = new Map();
  compras.forEach((c) => {
    const key = `${c.identificacionProveedor}|${c.numeroFactura}`;
    const monto = porDocumento.get(key);
    if (monto) resultado.set(c.id, monto);
  });
  return resultado;
}

// Saldo pendiente real: total de la compra menos lo pagado menos las NC
// recibidas vinculadas. Antes solo restaba pagos — una compra con una NC ya
// recibida del proveedor seguía apareciendo como si se debiera el monto completo.
function calcularSaldoConNC(importeTotal, pagado, notaCredito) {
  return round2(importeTotal - (pagado || 0) - (notaCredito || 0));
}

// GET /api/cxp/vigentes — compras no anuladas con saldo pendiente > 0
router.get('/vigentes', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);

    const compras = await db.facturas_compra.findMany({
      where: { empresaId, anulada: false },
      select: {
        id: true, numeroFactura: true, fechaEmision: true, importeTotal: true,
        razonSocialProveedor: true, identificacionProveedor: true, proveedorId: true, origenRegistro: true,
        condicionPago: true, fechaVencimiento: true,
      },
      orderBy: { fechaEmision: 'desc' },
    });

    const [pagado, notaCredito] = await Promise.all([
      obtenerPagadoPorCompra(db, empresaId, compras.map((c) => c.id)),
      obtenerNotasCreditoPorCompra(db, empresaId, compras),
    ]);
    const vigentes = compras
      .map((c) => ({
        ...c,
        pagado: pagado.get(c.id) || 0,
        notaCredito: notaCredito.get(c.id) || 0,
        saldoPendiente: calcularSaldoConNC(c.importeTotal, pagado.get(c.id), notaCredito.get(c.id)),
      }))
      .filter((c) => c.saldoPendiente > 0.009);

    res.json({ success: true, data: vigentes });
  } catch (error) {
    console.error('GET /cxp/vigentes:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener las cuentas vigentes' });
  }
});

// GET /api/cxp/canceladas — compras con saldo 0 y al menos un pago no anulado
router.get('/canceladas', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);

    const compras = await db.facturas_compra.findMany({
      where: { empresaId, anulada: false },
      select: {
        id: true, numeroFactura: true, fechaEmision: true, importeTotal: true,
        razonSocialProveedor: true, identificacionProveedor: true, proveedorId: true,
      },
      orderBy: { fechaEmision: 'desc' },
    });

    const [pagado, notaCredito] = await Promise.all([
      obtenerPagadoPorCompra(db, empresaId, compras.map((c) => c.id)),
      obtenerNotasCreditoPorCompra(db, empresaId, compras),
    ]);
    const canceladas = compras
      .map((c) => ({
        ...c,
        pagado: pagado.get(c.id) || 0,
        notaCredito: notaCredito.get(c.id) || 0,
        saldoPendiente: calcularSaldoConNC(c.importeTotal, pagado.get(c.id), notaCredito.get(c.id)),
      }))
      // Cancelada = saldo en 0, ya sea por pago real, por NC, o combinación de ambos.
      .filter((c) => (c.pagado > 0 || c.notaCredito > 0) && c.saldoPendiente <= 0.009);

    res.json({ success: true, data: canceladas });
  } catch (error) {
    console.error('GET /cxp/canceladas:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener las cuentas canceladas' });
  }
});

// GET /api/cxp/compras/:compraId/pagos — historial de una compra
router.get('/compras/:compraId/pagos', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const compraId = parseIntSafe(req.params.compraId);
    if (!compraId) return res.status(400).json({ success: false, mensaje: 'Compra inválida' });

    const pagos = await db.pagos_proveedor.findMany({
      where: { empresaId, compraId },
      include: { banco: { select: { nombre: true } }, cheque: { select: { numero: true } } },
      orderBy: { fecha: 'desc' },
    });
    res.json({ success: true, data: pagos });
  } catch (error) {
    console.error('GET /cxp/compras/:compraId/pagos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el historial de pagos' });
  }
});

// GET /api/cxp/pagos — historial global con filtros
router.get('/pagos', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const { proveedorId, desde, hasta, metodoPago, anulado } = req.query;

    const where = { empresaId };
    if (proveedorId) where.proveedorId = parseIntSafe(proveedorId);
    if (metodoPago) where.metodoPago = metodoPago;
    if (anulado !== undefined) where.anulado = anulado === 'true';
    if (desde || hasta) {
      where.fecha = {};
      if (desde) where.fecha.gte = new Date(desde);
      if (hasta) { const h = new Date(hasta); h.setHours(23, 59, 59, 999); where.fecha.lte = h; }
    }

    const pagos = await db.pagos_proveedor.findMany({
      where,
      include: {
        compra: { select: { numeroFactura: true, razonSocialProveedor: true } },
        banco: { select: { nombre: true } },
      },
      orderBy: { fecha: 'desc' },
      take: 200,
    });
    res.json({ success: true, data: pagos });
  } catch (error) {
    console.error('GET /cxp/pagos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el historial de pagos' });
  }
});

// Un pago a proveedor con todo lo que arrastra: saldo, cheque, asiento, caja y
// caja chica. Lo usan esta pantalla y el registro de una compra ya pagada.
// Sin `monto` se paga todo el saldo.
async function registrarPagoProveedor(tx, {
  empresaId, usuarioId, compraId: compraIdNum, monto, metodoPago, fecha, bancoId, chequeId,
  cajaChicaId: cajaChicaIdNum = null, referencia, observaciones, fechaCobroCheque, saleDeCaja, anticipoId,
}) {
  await tx.$queryRaw`SELECT id FROM facturas_compra WHERE id = ${compraIdNum} FOR UPDATE`;

  const compra = await tx.facturas_compra.findFirst({ where: { id: compraIdNum, empresaId } });
  if (!compra) throw Object.assign(new Error('Compra no encontrada'), { status: 404 });
  if (compra.anulada) throw Object.assign(new Error('La compra está anulada'), { status: 400 });
  if (compra.egresoCajaRegistrado) {
    throw Object.assign(new Error('Esta compra ya se pagó desde la caja al registrarla'), { status: 409 });
  }

  const [agregados, notaCredito] = await Promise.all([
    tx.pagos_proveedor.aggregate({
      where: { empresaId, compraId: compraIdNum, anulado: false },
      _sum: { monto: true },
    }),
    obtenerNotasCreditoPorCompra(tx, empresaId, [compra]),
  ]);
  const saldoPendiente = calcularSaldoConNC(compra.importeTotal, agregados._sum.monto, notaCredito.get(compra.id));
  const montoNum = monto == null ? saldoPendiente : round2(monto);
  if (!(montoNum > 0)) throw Object.assign(new Error('La compra no tiene saldo por pagar'), { status: 409 });
  if (montoNum > saldoPendiente + 0.01) {
    throw Object.assign(new Error(`El monto excede el saldo pendiente (${saldoPendiente.toFixed(2)})`), { status: 409 });
  }

  // Pago con caja chica: el fondo debe estar activo y tener saldo — se
  // descuenta como cualquier otro egreso (ver movimientos_caja_chica
  // tipo COMPRA, creado abajo).
  let fondo = null;
  if (cajaChicaIdNum) {
    fondo = await tx.cajas_chicas.findFirst({
      where: { id: cajaChicaIdNum, empresaId },
      include: { movimientos: { where: { anulado: false } } },
    });
    if (!fondo) throw Object.assign(new Error('Fondo de caja chica no encontrado'), { status: 404 });
    if (fondo.estado !== 'ACTIVO') throw Object.assign(new Error('El fondo de caja chica está cerrado'), { status: 409 });
    const saldoFondo = calcularSaldoCajaChica(fondo.movimientos);
    if (montoNum > saldoFondo + 0.009) {
      throw Object.assign(new Error(`El monto ($${montoNum}) supera el saldo disponible del fondo ($${saldoFondo})`), { status: 409 });
    }
  }

  const anticipo = metodoPago === 'anticipo'
    ? await usarAnticipoProveedor(tx, { empresaId, anticipoId, compra, monto: montoNum })
    : null;

  const numero = await siguienteNumeroGenerico({ modelo: 'pagos_proveedor', prefijo: 'OP', empresaId, fecha: fecha || new Date(), tx });

  // El cheque queda anotado en el control de cheques de la cuenta.
  let chequeIdFinal = chequeId ? parseIntSafe(chequeId) : null;
  if (!chequeIdFinal && metodoPago === 'cheque' && bancoId && referencia) {
    const cheque = await registrarChequeEmitido(tx, {
      empresaId, bancoId: parseIntSafe(bancoId), numero: referencia,
      beneficiario: compra.razonSocialProveedor, fecha: fecha || new Date(), fechaCobro: fechaCobroCheque || null,
      monto: montoNum, concepto: `Pago ${numero} compra ${compra.numeroFactura}`,
      proveedorId: compra.proveedorId || null, usuarioId: usuarioId || null, acumular: true,
    });
    chequeIdFinal = cheque?.id || null;
  }

  const nuevo = await tx.pagos_proveedor.create({
    data: {
      empresaId, compraId: compraIdNum, proveedorId: compra.proveedorId || null,
      numero, fecha: fecha ? new Date(fecha) : new Date(), monto: montoNum, metodoPago,
      bancoId: bancoId ? parseIntSafe(bancoId) : null,
      chequeId: chequeIdFinal,
      cajaChicaId: cajaChicaIdNum,
      anticipoId: anticipo?.id || null,
      referencia: anticipo ? anticipo.numero : (referencia || null), observaciones: observaciones || null,
      usuarioId: usuarioId || null,
    },
  });

  await crearAsientoPagoProveedor({ pagoId: nuevo.id, usuarioId: usuarioId, fecha: nuevo.fecha, db: tx });

  // El efectivo puede salir de la caja del día o de otro lado (gerencia):
  // lo indica quien paga.
  if (metodoPago === 'efectivo' && saleDeCaja === true) {
    await registrarMovimientoCaja({
      tx, empresaId, usuarioId: usuarioId, fecha: nuevo.fecha, tipo: 'EGRESO', categoria: 'PAGO_PROVEEDOR',
      monto: montoNum, descripcion: `Pago ${numero} — compra ${compra.numeroFactura}`,
      referencia: numero, origenId: nuevo.id, metadata: { pagoId: nuevo.id, compraId: compraIdNum },
    });
  }

  if (fondo) {
    const numeroMov = await siguienteNumeroGenerico({ modelo: 'movimientos_caja_chica', prefijo: 'COM', empresaId, fecha: nuevo.fecha, tx });
    await tx.movimientos_caja_chica.create({
      data: {
        cajaChicaId: fondo.id, empresaId,
        numero: numeroMov, tipo: 'COMPRA',
        fecha: nuevo.fecha,
        concepto: `Compra ${compra.numeroFactura} — ${compra.razonSocialProveedor}`,
        monto: montoNum,
        nroComprobante: compra.numeroFactura,
        proveedor: compra.razonSocialProveedor,
        facturaCompraId: compra.id,
        pagoProveedorId: nuevo.id,
        usuarioId: usuarioId,
      },
    });
  }

  return nuevo;
}

// POST /api/cxp/pagos — registrar pago (parcial o total)
router.post('/pagos', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const { compraId, monto, metodoPago, fecha, bancoId, chequeId, cajaChicaId, referencia, observaciones, fechaCobroCheque, saleDeCaja, anticipoId } = req.body || {};

    const compraIdNum = parseIntSafe(compraId);
    if (!compraIdNum) return res.status(400).json({ success: false, mensaje: 'Compra requerida' });

    const montoNum = round2(monto);
    if (!(montoNum > 0)) return res.status(400).json({ success: false, mensaje: 'El monto debe ser mayor a cero' });

    // El anticipo solo se aplica de a una compra; no sirve para registrar anticipos ni pagos juntos.
    const conAnticipo = metodoPago === 'anticipo';
    if (!conAnticipo && !METODOS_VALIDOS.includes(String(metodoPago))) {
      return res.status(400).json({ success: false, mensaje: `metodoPago debe ser uno de: ${METODOS_VALIDOS.join(', ')}` });
    }

    const cajaChicaIdNum = metodoPago === 'caja_chica' ? parseIntSafe(cajaChicaId) : null;
    if (metodoPago === 'caja_chica' && !cajaChicaIdNum) {
      return res.status(400).json({ success: false, mensaje: 'Seleccione el fondo de caja chica' });
    }

    const pago = await db.$transaction((tx) => registrarPagoProveedor(tx, {
      empresaId, usuarioId: req.usuario?.id, compraId: compraIdNum, monto: montoNum, metodoPago,
      fecha, bancoId: conAnticipo ? null : bancoId, chequeId: conAnticipo ? null : chequeId,
      cajaChicaId: cajaChicaIdNum, referencia, observaciones, fechaCobroCheque, saleDeCaja,
      anticipoId: parseIntSafe(anticipoId),
    }));

    res.status(201).json({ success: true, data: pago });
  } catch (error) {
    console.error('POST /cxp/pagos:', error);
    res.status(error.status || 500).json({ success: false, mensaje: error.message || 'No se pudo registrar el pago' });
  }
});

// POST /api/cxp/pagos/varios — paga el saldo completo de varias compras a la vez
// (p. ej. las que entran por el Buzón SRI y ya estaban pagadas). O todas o ninguna.
const MAX_PAGOS_JUNTOS = 100;
router.post('/pagos/varios', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const { compraIds, metodoPago, fecha, bancoId, cajaChicaId, referencia, saleDeCaja } = req.body || {};

    const ids = [...new Set((Array.isArray(compraIds) ? compraIds : []).map(parseIntSafe).filter(Boolean))].sort((a, b) => a - b);
    if (!ids.length) return res.status(400).json({ success: false, mensaje: 'Seleccione al menos una compra' });
    if (ids.length > MAX_PAGOS_JUNTOS) {
      return res.status(400).json({ success: false, mensaje: `Puede pagar hasta ${MAX_PAGOS_JUNTOS} compras a la vez` });
    }
    if (!METODOS_VALIDOS.includes(String(metodoPago))) {
      return res.status(400).json({ success: false, mensaje: 'Forma de pago no válida' });
    }
    const cajaChicaIdNum = metodoPago === 'caja_chica' ? parseIntSafe(cajaChicaId) : null;
    if (metodoPago === 'caja_chica' && !cajaChicaIdNum) {
      return res.status(400).json({ success: false, mensaje: 'Seleccione el fondo de caja chica' });
    }
    // Lo que sale de la caja del día sale hoy: no se reescriben cajas anteriores.
    const deCaja = metodoPago === 'efectivo' && saleDeCaja === true;

    const pagos = await db.$transaction(async (tx) => {
      const compras = await tx.facturas_compra.findMany({
        where: { empresaId, id: { in: ids } }, select: { id: true, numeroFactura: true, fechaEmision: true },
      });
      if (compras.length !== ids.length) throw Object.assign(new Error('Alguna compra ya no existe'), { status: 404 });
      const porId = new Map(compras.map((c) => [c.id, c]));
      const hechos = [];
      for (const id of ids) {
        const compra = porId.get(id);
        try {
          hechos.push(await registrarPagoProveedor(tx, {
            empresaId, usuarioId: req.usuario?.id, compraId: id, metodoPago,
            fecha: deCaja ? new Date() : (fecha || compra.fechaEmision),
            bancoId, cajaChicaId: cajaChicaIdNum, referencia, saleDeCaja: deCaja,
          }));
        } catch (error) {
          if (error.status) error.message = `Compra ${compra.numeroFactura}: ${error.message}`;
          throw error;
        }
      }
      return hechos;
    }, { maxWait: 10000, timeout: 60000 });

    res.status(201).json({ success: true, data: { cantidad: pagos.length, total: round2(pagos.reduce((s, p) => s + Number(p.monto), 0)) } });
  } catch (error) {
    console.error('POST /cxp/pagos/varios:', error);
    res.status(error.status || 500).json({ success: false, mensaje: error.message || 'No se pudieron registrar los pagos' });
  }
});

// GET /api/cxp/reporte/antiguedad — antigüedad de saldos por rangos
router.get('/reporte/antiguedad', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);

    const compras = await db.facturas_compra.findMany({
      where: { empresaId, anulada: false },
      select: { id: true, numeroFactura: true, condicionPago: true, fechaVencimiento: true, fechaEmision: true, importeTotal: true, razonSocialProveedor: true, identificacionProveedor: true, proveedorId: true },
    });

    const [pagado, notaCredito] = await Promise.all([
      obtenerPagadoPorCompra(db, empresaId, compras.map((c) => c.id)),
      obtenerNotasCreditoPorCompra(db, empresaId, compras),
    ]);
    const vigentes = compras
      .map((c) => ({
        ...c,
        pagado: pagado.get(c.id) || 0,
        notaCredito: notaCredito.get(c.id) || 0,
        saldoPendiente: calcularSaldoConNC(c.importeTotal, pagado.get(c.id), notaCredito.get(c.id)),
      }))
      .filter((c) => c.saldoPendiente > 0.009);

    const totales = { por_vencer: 0, d0_30: 0, d31_60: 0, d61_90: 0, d91_mas: 0 };
    const detalle = { por_vencer: [], d0_30: [], d31_60: [], d61_90: [], d91_mas: [] };
    vigentes.forEach((c) => {
      const dias = diasVencidos(c);
      const rango = rangoAntiguedad(c, dias);
      totales[rango] = round2(totales[rango] + c.saldoPendiente);
      detalle[rango].push({ ...c, diasVencidos: dias });
    });

    res.json({ success: true, data: { totales, detalle, totalGeneral: round2(vigentes.reduce((s, c) => s + c.saldoPendiente, 0)) } });
  } catch (error) {
    console.error('GET /cxp/reporte/antiguedad:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo generar el reporte' });
  }
});

// PATCH /api/cxp/compras/:compraId/vencimiento — condición y vencimiento de una
// compra ya registrada. No toca valores ni asientos.
router.patch('/compras/:compraId/vencimiento', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const id = parseIntSafe(req.params.compraId);
    const compra = id ? await db.facturas_compra.findFirst({ where: { id, empresaId, anulada: false }, select: { id: true, fechaEmision: true } }) : null;
    if (!compra) return res.status(404).json({ success: false, mensaje: 'Compra no encontrada' });
    const data = resolverVencimiento({
      condicionPago: req.body?.condicionPago, fechaVencimiento: req.body?.fechaVencimiento, fechaEmision: compra.fechaEmision,
    });
    await db.facturas_compra.update({ where: { id: compra.id }, data });
    res.json({ success: true, data });
  } catch (error) {
    if (!error.status) console.error('PATCH /cxp/compras/:compraId/vencimiento:', error);
    res.status(error.status || 500).json({ success: false, mensaje: error.status ? error.message : 'No se pudo guardar el vencimiento' });
  }
});

// Consulta única del estado de cuenta: la usan la pantalla, el PDF, el Excel y el correo.
async function detalleEstadoCuenta(db, empresaId, proveedorId) {
  const [compras, pagos] = await Promise.all([
    db.facturas_compra.findMany({
      where: { empresaId, proveedorId, anulada: false },
      select: { id: true, numeroFactura: true, fechaEmision: true, importeTotal: true, identificacionProveedor: true },
      orderBy: { fechaEmision: 'asc' },
    }),
    db.pagos_proveedor.findMany({
      where: { empresaId, proveedorId, anulado: false },
      select: { id: true, numero: true, fecha: true, monto: true, metodoPago: true, compraId: true },
      orderBy: { fecha: 'asc' },
    }),
  ]);
  const [pagado, notaCredito] = await Promise.all([
    obtenerPagadoPorCompra(db, empresaId, compras.map((c) => c.id)),
    obtenerNotasCreditoPorCompra(db, empresaId, compras),
  ]);

  return {
    compras: compras.map((c) => ({
      ...c,
      pagado: pagado.get(c.id) || 0,
      notaCredito: notaCredito.get(c.id) || 0,
      saldoPendiente: calcularSaldoConNC(c.importeTotal, pagado.get(c.id), notaCredito.get(c.id)),
    })),
    pagos,
  };
}

router.get('/reporte/estado-cuenta/exportar', autorizarPermiso('cxp.ver'), rutaExportar({ tipo: 'proveedor', campoId: 'proveedorId', detalle: detalleEstadoCuenta }));

// GET /api/cxp/reporte/estado-cuenta — proveedores con saldo o detalle de uno
router.get('/reporte/estado-cuenta', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const proveedorId = parseIntSafe(req.query.proveedorId);

    if (!proveedorId) {
      const compras = await db.facturas_compra.findMany({
        where: { empresaId, anulada: false },
        select: { id: true, numeroFactura: true, proveedorId: true, importeTotal: true, razonSocialProveedor: true, identificacionProveedor: true },
      });
      const [pagado, notaCredito] = await Promise.all([
        obtenerPagadoPorCompra(db, empresaId, compras.map((c) => c.id)),
        obtenerNotasCreditoPorCompra(db, empresaId, compras),
      ]);
      const proveedoresMap = new Map();
      compras.forEach((c) => {
        const saldo = calcularSaldoConNC(c.importeTotal, pagado.get(c.id), notaCredito.get(c.id));
        if (saldo > 0.009) {
          const key = c.identificacionProveedor || `noid-${c.id}`;
          if (!proveedoresMap.has(key)) proveedoresMap.set(key, { razonSocial: c.razonSocialProveedor, identificacion: c.identificacionProveedor, proveedorId: c.proveedorId, saldoTotal: 0 });
          proveedoresMap.get(key).saldoTotal = round2(proveedoresMap.get(key).saldoTotal + saldo);
        }
      });
      return res.json({ success: true, data: Array.from(proveedoresMap.values()).sort((a, b) => b.saldoTotal - a.saldoTotal) });
    }

    res.json({ success: true, data: await detalleEstadoCuenta(db, empresaId, proveedorId) });
  } catch (error) {
    console.error('GET /cxp/reporte/estado-cuenta:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo generar el reporte' });
  }
});

// ─── TARJETAS DE CRÉDITO ──────────────────────────────────────────

const TIPOS_MOV_TARJETA = ['CARGO', 'PAGO', 'NOTA_CREDITO'];

// GET /api/cxp/tarjetas
router.get('/tarjetas', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const { prisma: db } = req;
    const empresaId = obtenerEmpresaId(req);
    const rows = await db.$queryRaw`
      SELECT t.*,
        COALESCE(SUM(CASE WHEN m.tipo = 'CARGO' AND m.estado != 'ANULADO' THEN m.monto ELSE 0 END), 0) AS "totalCargos",
        COALESCE(SUM(CASE WHEN m.tipo IN ('PAGO','NOTA_CREDITO') AND m.estado != 'ANULADO' THEN m.monto ELSE 0 END), 0) AS "totalPagos"
      FROM "tarjetas_credito" t
      LEFT JOIN "movimientos_tarjeta" m ON m."tarjetaId" = t.id
      WHERE t."empresaId" = ${empresaId}
      GROUP BY t.id
      ORDER BY t.activa DESC, t.nombre
    `;
    const data = rows.map((r) => ({
      id: Number(r.id), nombre: r.nombre, numero: r.numero, banco: r.banco,
      limiteCredito: parseFloat(r.limiteCredito || 0),
      corte: Number(r.corte), vencimientoPago: Number(r.vencimientoPago),
      activa: Boolean(r.activa),
      totalCargos: parseFloat(r.totalCargos || 0),
      totalPagos: parseFloat(r.totalPagos || 0),
      saldo: parseFloat(r.totalCargos || 0) - parseFloat(r.totalPagos || 0),
    }));
    res.json({ success: true, data });
  } catch (error) {
    console.error('GET /cxp/tarjetas:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener las tarjetas' });
  }
});

// POST /api/cxp/tarjetas
router.post('/tarjetas', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const { prisma: db } = req;
    const empresaId = obtenerEmpresaId(req);
    const { nombre, numero, banco, limiteCredito, corte, vencimientoPago } = req.body || {};
    if (!nombre?.trim()) return res.status(400).json({ success: false, mensaje: 'El nombre de la tarjeta es requerido' });
    if (!banco?.trim())  return res.status(400).json({ success: false, mensaje: 'El banco es requerido' });
    const result = await db.$queryRaw`
      INSERT INTO "tarjetas_credito" ("empresaId", "nombre", "numero", "banco", "limiteCredito", "corte", "vencimientoPago", "createdAt", "updatedAt")
      VALUES (${empresaId}, ${nombre.trim()}, ${(numero || '****').trim()}, ${banco.trim()},
              ${parseFloat(limiteCredito || 0)}, ${parseInt(corte || 20, 10)}, ${parseInt(vencimientoPago || 10, 10)}, NOW(), NOW())
      RETURNING id
    `;
    res.status(201).json({ success: true, data: { id: Number(result[0].id) } });
  } catch (error) {
    console.error('POST /cxp/tarjetas:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo crear la tarjeta' });
  }
});

// GET /api/cxp/tarjetas/:id/movimientos
router.get('/tarjetas/:id/movimientos', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const { prisma: db } = req;
    const empresaId = obtenerEmpresaId(req);
    const tarjetaId = parseIntSafe(req.params.id);
    if (!tarjetaId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });
    const { desde, hasta } = req.query;
    const rows = await db.$queryRaw`
      SELECT m.* FROM "movimientos_tarjeta" m
      WHERE m."tarjetaId" = ${tarjetaId} AND m."empresaId" = ${empresaId}
        AND (${desde ?? null}::text IS NULL OR m.fecha >= ${desde ? new Date(desde) : new Date(0)})
        AND (${hasta ?? null}::text IS NULL OR m.fecha <= ${hasta ? new Date(new Date(hasta).setHours(23,59,59)) : new Date()})
      ORDER BY m.fecha DESC, m.id DESC
    `;
    res.json({
      success: true,
      data: rows.map((r) => ({
        id: Number(r.id), fecha: r.fecha, concepto: r.concepto,
        monto: parseFloat(r.monto || 0), tipo: r.tipo, referencia: r.referencia || null,
        estado: r.estado, observaciones: r.observaciones || null,
      })),
    });
  } catch (error) {
    console.error('GET /cxp/tarjetas/:id/movimientos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener movimientos' });
  }
});

// POST /api/cxp/tarjetas/:id/movimientos
router.post('/tarjetas/:id/movimientos', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const { prisma: db } = req;
    const empresaId = obtenerEmpresaId(req);
    const tarjetaId = parseIntSafe(req.params.id);
    if (!tarjetaId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { fecha, concepto, monto, tipo, referencia, observaciones } = req.body || {};
    if (!concepto?.trim()) return res.status(400).json({ success: false, mensaje: 'El concepto es requerido' });
    const montoNum = parseFloat(monto || 0);
    if (!(montoNum > 0)) return res.status(400).json({ success: false, mensaje: 'El monto debe ser mayor a cero' });
    const tipoLimpio = tipo || 'CARGO';
    if (!TIPOS_MOV_TARJETA.includes(tipoLimpio)) {
      return res.status(400).json({ success: false, mensaje: `Tipo inválido. Válidos: ${TIPOS_MOV_TARJETA.join(', ')}` });
    }

    // Verify tarjeta belongs to empresa
    const tar = await db.$queryRaw`SELECT id FROM "tarjetas_credito" WHERE id = ${tarjetaId} AND "empresaId" = ${empresaId}`;
    if (!tar.length) return res.status(404).json({ success: false, mensaje: 'Tarjeta no encontrada' });

    const result = await db.$queryRaw`
      INSERT INTO "movimientos_tarjeta"
        ("empresaId", "tarjetaId", "fecha", "concepto", "monto", "tipo", "referencia", "observaciones", "usuarioId", "createdAt", "updatedAt")
      VALUES (${empresaId}, ${tarjetaId}, ${fecha ? new Date(fecha) : new Date()},
              ${concepto.trim()}, ${montoNum}, ${tipoLimpio}, ${referencia || null},
              ${observaciones || null}, ${req.usuario?.id || null}, NOW(), NOW())
      RETURNING id
    `;
    res.status(201).json({ success: true, data: { id: Number(result[0].id) } });
  } catch (error) {
    console.error('POST /cxp/tarjetas/:id/movimientos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo registrar el movimiento' });
  }
});

// GET /api/cxp/libro-tarjetas
router.get('/libro-tarjetas', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const { prisma: db } = req;
    const empresaId = obtenerEmpresaId(req);
    const { tarjetaId, desde, hasta, tipo } = req.query;
    const tarId = parseIntSafe(tarjetaId);
    const rows = await db.$queryRaw`
      SELECT m.*, t.nombre AS tarjeta_nombre, t.banco AS tarjeta_banco
      FROM "movimientos_tarjeta" m
      JOIN "tarjetas_credito" t ON t.id = m."tarjetaId"
      WHERE m."empresaId" = ${empresaId}
        AND (${tarId ?? null}::text IS NULL OR m."tarjetaId" = ${tarId ?? 0})
        AND (${tipo ?? null}::text IS NULL OR m.tipo = ${tipo ?? ''})
        AND (${desde ?? null}::text IS NULL OR m.fecha >= ${desde ? new Date(desde) : new Date(0)})
        AND (${hasta ?? null}::text IS NULL OR m.fecha <= ${hasta ? new Date(new Date(hasta).setHours(23,59,59)) : new Date()})
      ORDER BY m.fecha DESC, m.id DESC
      LIMIT 500
    `;
    res.json({
      success: true,
      data: rows.map((r) => ({
        id: Number(r.id), fecha: r.fecha, concepto: r.concepto,
        monto: parseFloat(r.monto || 0), tipo: r.tipo, estado: r.estado,
        referencia: r.referencia || null,
        tarjetaId: Number(r.tarjetaId), tarjetaNombre: r.tarjeta_nombre, tarjetaBanco: r.tarjeta_banco,
      })),
    });
  } catch (error) {
    console.error('GET /cxp/libro-tarjetas:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el libro de tarjetas' });
  }
});

// PATCH /api/cxp/pagos/:id/anular
router.patch('/pagos/:id/anular', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const db = req.prisma;
    const empresaId = obtenerEmpresaId(req);
    const id = parseIntSafe(req.params.id);
    if (!id) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const pago = await db.pagos_proveedor.findFirst({ where: { id, empresaId } });
    if (!pago) return res.status(404).json({ success: false, mensaje: 'Pago no encontrado' });
    if (pago.anulado) return res.status(400).json({ success: false, mensaje: 'El pago ya está anulado' });

    await db.$transaction(async (tx) => {
      // Dos anulaciones a la vez no deben devolver dos veces el saldo.
      await tx.$queryRaw`SELECT id FROM pagos_proveedor WHERE id = ${id} FOR UPDATE`;
      const vigente = await tx.pagos_proveedor.findFirst({ where: { id, empresaId, anulado: false }, select: { id: true } });
      if (!vigente) throw Object.assign(new Error('El pago ya está anulado'), { status: 409 });
      await devolverAnticipoProveedor(tx, { empresaId, anticipoId: pago.anticipoId, monto: pago.monto });
      await crearAsientoReversoPagoProveedor({ pagoId: id, usuarioId: req.usuario?.id, db: tx });
      await liberarChequeDePago(tx, pago);
      await devolverEfectivo(tx, {
        empresaId, usuarioId: req.usuario?.id, origenId: id, tipoOriginal: 'EGRESO',
        categorias: ['PAGO_PROVEEDOR'], descripcion: `Anulación del pago ${pago.numero}`,
      });
      await tx.pagos_proveedor.update({
        where: { id },
        data: {
          anulado: true,
          motivoAnulacion: req.body?.motivo || null,
          fechaAnulacion: new Date(),
          usuarioAnulacionId: req.usuario?.id || null,
        },
      });

      // Si se pagó con caja chica, anular también el movimiento del fondo
      // (tipo COMPRA) para que el saldo disponible se revierta.
      if (pago.cajaChicaId) {
        await tx.movimientos_caja_chica.updateMany({
          where: { pagoProveedorId: id, anulado: false },
          data: { anulado: true, motivoAnulacion: `Pago anulado: ${req.body?.motivo || 'sin motivo'}` },
        });
      }
    });

    res.json({ success: true });
  } catch (error) {
    console.error('PATCH /cxp/pagos/:id/anular:', error);
    res.status(error.status || 500).json({ success: false, mensaje: error.status ? error.message : 'No se pudo anular el pago' });
  }
});

module.exports = router;
module.exports.registrarPagoProveedor = registrarPagoProveedor;
module.exports.METODOS_VALIDOS = METODOS_VALIDOS;
