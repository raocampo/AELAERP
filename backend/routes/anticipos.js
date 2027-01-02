/**
 * AELA — Anticipos de Clientes y Proveedores
 * /api/anticipos/clientes  — anticipos recibidos de clientes (antes de facturar)
 * /api/anticipos/proveedores — anticipos pagados a proveedores (antes de recibir factura)
 */
const express = require('express');
const prisma  = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloMediumOPro } = require('../middleware/edition');
const {
  crearAsientoAnticipoProveedor,
  crearAsientoReversoAnticipoProveedor,
  siguienteNumeroGenerico,
  round2,
} = require('../utils/contabilidad');

const { crearAnticipoCliente, anularAnticipoCliente } = require('../utils/anticiposCliente');
const { exigirPropio } = require('../utils/referenciasEmpresa');

const { devolverEfectivo } = require('../utils/cajaEfectivo');
const { registrarMovimientoCaja } = require('../utils/caja');

const router = express.Router();

router.use(proteger);
router.use(soloMediumOPro);

// req.prisma solo se setea cuando resolverTenant resuelve un tenant por
// subdominio (SaaS) — en monoinstancia/cliente directo queda undefined.
function db(req) { return req.prisma || prisma; }
function empresaId(req) { return req.empresa?.id ?? req.usuario?.empresaId ?? 1; }
function usuarioId(req) { return req.usuario?.id; }

const METODOS_VALIDOS = ['efectivo', 'transferencia', 'cheque', 'tarjeta', 'app'];

// ════════════════════════════════════════════════════════════════════
// ANTICIPOS DE CLIENTES
// ════════════════════════════════════════════════════════════════════

// GET /api/anticipos/clientes?estado=pendientes|todos
router.get('/clientes', autorizarPermiso('cxc.ver'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const solo = req.query.estado === 'todos' ? undefined : 'pendientes';

    const anticipos = await db(req).anticipos_cliente.findMany({
      where: {
        empresaId: empId,
        anulado: false,
        ...(solo === 'pendientes' ? { saldoPendiente: { gt: 0 } } : {}),
      },
      include: { cliente: { select: { id: true, identificacion: true, razonSocial: true } } },
      orderBy: { fecha: 'desc' },
    });

    res.json({ success: true, data: anticipos });
  } catch (err) {
    console.error('GET /anticipos/clientes:', err);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener los anticipos' });
  }
});

// GET /api/anticipos/clientes/saldo?identificacion= — anticipos con saldo
// que el cliente puede usar como pago al facturarle (POS / nueva factura),
// en cualquier empresa (2026-12-20). Mismo formato que /trade-in/pendientes.
router.get('/clientes/saldo', autorizarPermiso(['facturacion.emitir', 'pos.usar', 'cxc.ver']), async (req, res) => {
  try {
    const empId = empresaId(req);
    const identificacion = String(req.query.identificacion || '').trim();
    if (!identificacion || identificacion === '9999999999999') return res.json({ success: true, data: [] });
    const clientes = await db(req).clientes.findMany({ where: { empresaId: empId, identificacion }, select: { id: true } });
    if (!clientes.length) return res.json({ success: true, data: [] });
    const lista = await db(req).anticipos_cliente.findMany({
      where: { empresaId: empId, clienteId: { in: clientes.map((c) => c.id) }, anulado: false, saldoPendiente: { gt: 0 }, NOT: { metodoPago: 'tradein' } },
      orderBy: { id: 'asc' },
      select: { id: true, numero: true, fecha: true, saldoPendiente: true, monto: true },
    });
    res.json({
      success: true,
      data: lista.map((a) => ({
        tipo: 'ANTICIPO', clave: `ANT-${a.id}`, anticipoId: a.id, numero: a.numero, fecha: a.fecha,
        saldo: Number(a.saldoPendiente), monto: Number(a.monto),
      })),
    });
  } catch (err) {
    console.error('GET /anticipos/clientes/saldo:', err);
    res.status(500).json({ success: false, mensaje: 'No se pudo consultar el saldo del cliente' });
  }
});

// GET /api/anticipos/clientes/historial — todos incluyendo anulados
router.get('/clientes/historial', autorizarPermiso('cxc.ver'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const anticipos = await db(req).anticipos_cliente.findMany({
      where: { empresaId: empId },
      include: { cliente: { select: { id: true, identificacion: true, razonSocial: true } } },
      orderBy: { fecha: 'desc' },
    });
    res.json({ success: true, data: anticipos });
  } catch (err) {
    console.error('GET /anticipos/clientes/historial:', err);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el historial' });
  }
});

// POST /api/anticipos/clientes
router.post('/clientes', autorizarPermiso('cxc.gestionar'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const { clienteId, nombreCliente, monto, fecha, metodoPago, referencia, observaciones, bancoId } = req.body;

    if (!nombreCliente?.trim()) return res.status(400).json({ success: false, mensaje: 'El nombre del cliente es requerido' });
    const montoNum = round2(parseFloat(monto));
    if (!(montoNum > 0)) return res.status(400).json({ success: false, mensaje: 'El monto debe ser mayor a cero' });
    if (!METODOS_VALIDOS.includes(metodoPago)) return res.status(400).json({ success: false, mensaje: 'Método de pago inválido' });
    await exigirPropio(db(req), 'clientes', clienteId, empId, 'Cliente no encontrado');

    const anticipo = await crearAnticipoCliente(db(req), {
      empresaId: empId,
      clienteId,
      nombreCliente,
      monto: montoNum,
      fecha: fecha || new Date(),
      metodoPago,
      referencia,
      observaciones,
      usuarioId: usuarioId(req),
      bancoId,
      registrarEnCaja: true, // solo actúa si el anticipo es en efectivo
    });
    const { numero } = anticipo;

    res.status(201).json({ success: true, data: anticipo, mensaje: `Anticipo ${numero} registrado` });
  } catch (err) {
    console.error('POST /anticipos/clientes:', err);
    res.status(err.status || 500).json({ success: false, mensaje: err.message || 'No se pudo registrar el anticipo' });
  }
});

// PATCH /api/anticipos/clientes/:id/anular
router.patch('/clientes/:id/anular', autorizarPermiso('cxc.gestionar'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const id = Number(req.params.id);
    const { motivo } = req.body;

    const anticipo = await db(req).anticipos_cliente.findFirst({ where: { id, empresaId: empId } });
    if (!anticipo) return res.status(404).json({ success: false, mensaje: 'Anticipo no encontrado' });
    if (anticipo.anulado) return res.status(400).json({ success: false, mensaje: 'El anticipo ya está anulado' });
    // El saldo de un equipo recibido en trade-in (módulo Equipos) va atado al
    // equipo que entró al stock: se anula desde allí para revertir ambos.
    if (anticipo.metodoPago === 'tradein') {
      return res.status(400).json({ success: false, mensaje: `Este saldo es de un equipo recibido en parte de pago (${anticipo.referencia || 'trade-in'}). Anúlelo desde Equipos → Trade-in.` });
    }

    // Anticipo cobrado al recibir un equipo en el taller: se anula desde la
    // orden, que además devuelve el efectivo en la caja del día.
    if (anticipo.ordenServicioId) {
      return res.status(400).json({ success: false, mensaje: `Este anticipo es de una orden de servicio. Anúlelo desde Servicio técnico → la orden, para registrar la devolución.` });
    }

    // Bloquea si ya se aplicó una parte en una factura (el reverso es por el
    // monto completo).
    await db(req).$transaction(async (tx) => {
      await anularAnticipoCliente(tx, { empresaId: empId, anticipoId: id, motivo, usuarioId: usuarioId(req) });
      await devolverEfectivo(tx, {
        empresaId: empId, usuarioId: usuarioId(req), origenId: id, tipoOriginal: 'INGRESO',
        categorias: ['ANTICIPO'], descripcion: `Devolución del anticipo ${anticipo.numero}`,
      });
    });

    res.json({ success: true, mensaje: `Anticipo ${anticipo.numero} anulado` });
  } catch (err) {
    console.error('PATCH /anticipos/clientes/:id/anular:', err);
    res.status(err.status || 500).json({ success: false, mensaje: err.message || 'No se pudo anular el anticipo' });
  }
});

// ════════════════════════════════════════════════════════════════════
// ANTICIPOS A PROVEEDORES
// ════════════════════════════════════════════════════════════════════

// GET /api/anticipos/proveedores?estado=pendientes|todos
router.get('/proveedores', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const solo = req.query.estado === 'todos' ? undefined : 'pendientes';

    const anticipos = await db(req).anticipos_proveedor.findMany({
      where: {
        empresaId: empId,
        anulado: false,
        ...(solo === 'pendientes' ? { saldoPendiente: { gt: 0 } } : {}),
      },
      include: { proveedor: { select: { id: true, identificacion: true, razonSocial: true } } },
      orderBy: { fecha: 'desc' },
    });

    res.json({ success: true, data: anticipos });
  } catch (err) {
    console.error('GET /anticipos/proveedores:', err);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener los anticipos' });
  }
});

// GET /api/anticipos/proveedores/historial — todos incluyendo anulados
router.get('/proveedores/historial', autorizarPermiso('cxp.ver'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const anticipos = await db(req).anticipos_proveedor.findMany({
      where: { empresaId: empId },
      include: { proveedor: { select: { id: true, identificacion: true, razonSocial: true } } },
      orderBy: { fecha: 'desc' },
    });
    res.json({ success: true, data: anticipos });
  } catch (err) {
    console.error('GET /anticipos/proveedores/historial:', err);
    res.status(500).json({ success: false, mensaje: 'No se pudo obtener el historial' });
  }
});

// POST /api/anticipos/proveedores
router.post('/proveedores', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const { proveedorId, nombreProveedor, monto, fecha, metodoPago, referencia, observaciones, saleDeCaja } = req.body;

    if (!nombreProveedor?.trim()) return res.status(400).json({ success: false, mensaje: 'El nombre del proveedor es requerido' });
    const montoNum = round2(parseFloat(monto));
    if (!(montoNum > 0)) return res.status(400).json({ success: false, mensaje: 'El monto debe ser mayor a cero' });
    if (!METODOS_VALIDOS.includes(metodoPago)) return res.status(400).json({ success: false, mensaje: 'Método de pago inválido' });

    const fechaDate = fecha ? new Date(fecha) : new Date();

    const numero = await siguienteNumeroGenerico({
      modelo: 'anticipos_proveedor',
      prefijo: 'ANT-PRV',
      empresaId: empId,
      fecha: fechaDate,
      tx: db(req),
    });

    // Enlazar el proveedor permite aplicar el anticipo a sus compras.
    const proveedor = await db(req).proveedores.findFirst({
      where: proveedorId
        ? { id: Number(proveedorId), empresaId: empId }
        : { empresaId: empId, razonSocial: { equals: nombreProveedor.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
    if (proveedorId && !proveedor) return res.status(404).json({ success: false, mensaje: 'Proveedor no encontrado' });

    const anticipo = await db(req).$transaction(async (tx) => {
    const anticipo = await tx.anticipos_proveedor.create({
      data: {
        empresaId: empId,
        proveedorId: proveedor?.id || null,
        nombreProveedor: nombreProveedor.trim(),
        numero,
        fecha: fechaDate,
        monto: montoNum,
        saldoPendiente: montoNum,
        metodoPago,
        referencia: referencia?.trim() || null,
        observaciones: observaciones?.trim() || null,
        usuarioId: usuarioId(req),
      },
    });

    await crearAsientoAnticipoProveedor({ anticipoId: anticipo.id, usuarioId: usuarioId(req), fecha: fechaDate, db: tx });
    if (metodoPago === 'efectivo' && saleDeCaja === true) {
      await registrarMovimientoCaja({
        tx, empresaId: empId, usuarioId: usuarioId(req), fecha: fechaDate, tipo: 'EGRESO', categoria: 'ANTICIPO_PROVEEDOR',
        monto: montoNum, descripcion: `Anticipo ${numero} — ${anticipo.nombreProveedor}`,
        referencia: numero, origenId: anticipo.id, metadata: { anticipoProveedorId: anticipo.id },
      });
    }
    return anticipo;
    });

    res.status(201).json({ success: true, data: anticipo, mensaje: `Anticipo ${numero} registrado` });
  } catch (err) {
    console.error('POST /anticipos/proveedores:', err);
    res.status(500).json({ success: false, mensaje: err.message || 'No se pudo registrar el anticipo' });
  }
});

// PATCH /api/anticipos/proveedores/:id/anular
router.patch('/proveedores/:id/anular', autorizarPermiso('cxp.gestionar'), async (req, res) => {
  try {
    const empId = empresaId(req);
    const id = Number(req.params.id);
    const { motivo } = req.body;

    const anticipo = await db(req).anticipos_proveedor.findFirst({ where: { id, empresaId: empId } });
    if (!anticipo) return res.status(404).json({ success: false, mensaje: 'Anticipo no encontrado' });
    if (anticipo.anulado) return res.status(400).json({ success: false, mensaje: 'El anticipo ya está anulado' });
    if (Number(anticipo.monto) - Number(anticipo.saldoPendiente) > 0.009) {
      return res.status(409).json({ success: false, mensaje: `El anticipo ${anticipo.numero} ya se aplicó en compras. Anule primero esos pagos.` });
    }

    await db(req).$transaction(async (tx) => {
      // Solo una anulación gana: la condición va en la propia escritura.
      const { count } = await tx.anticipos_proveedor.updateMany({
        where: { id, empresaId: empId, anulado: false, saldoPendiente: anticipo.saldoPendiente },
        data: { anulado: true, saldoPendiente: 0, motivoAnulacion: motivo?.trim() || null },
      });
      if (!count) throw Object.assign(new Error('El anticipo cambió mientras se anulaba. Recargue la lista.'), { status: 409 });
      await crearAsientoReversoAnticipoProveedor({ anticipoId: id, usuarioId: usuarioId(req), db: tx });
      await devolverEfectivo(tx, {
        empresaId: empId, usuarioId: usuarioId(req), origenId: id, tipoOriginal: 'EGRESO',
        categorias: ['ANTICIPO_PROVEEDOR'], descripcion: `Devolución del anticipo ${anticipo.numero}`,
      });
    });

    res.json({ success: true, mensaje: `Anticipo ${anticipo.numero} anulado` });
  } catch (err) {
    console.error('PATCH /anticipos/proveedores/:id/anular:', err);
    res.status(500).json({ success: false, mensaje: err.message || 'No se pudo anular el anticipo' });
  }
});

module.exports = router;
