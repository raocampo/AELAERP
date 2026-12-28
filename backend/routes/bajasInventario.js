const conContextoSubida = require('../utils/subidaConContexto');
/**
 * AELA — Bajas de inventario con respaldo tributario
 * /api/inventario/bajas
 *
 * Registro de bajas (destrucción o donación) que descuenta stock y genera su
 * asiento, con los datos de la declaración juramentada que exige el art. 28
 * num. 8 RLRTI (Circular NAC-DGECCGC26-00000006), acta en PDF, documentos
 * adjuntos y reporte anual de bajas justificadas vs pendientes.
 * Módulo inventarioHabilitado; GET → inventario.ver, resto → inventario.gestionar.
 * Lógica en utils/bajasInventario.js.
 */
const express = require('express');
const multer = require('multer');
const ExcelJS = require('exceljs');
const prisma = require('../config/prisma');
const { proteger } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { tienePermiso } = require('../utils/roles');
const bi = require('../utils/bajasInventario');
const { enviarActaBajaInventarioPdf } = require('../utils/pdfBajasInventario');
const { obtenerConfiguracionSistemaOperativa } = require('../utils/configuracionSistema');

const MAX_ADJUNTO = 5 * 1024 * 1024;
const MIME_PERMITIDOS = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'];
const MAX_ADJUNTOS_POR_BAJA = 20;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ADJUNTO } });

const router = express.Router();
router.use(proteger);
router.use(requiereModulo('inventarioHabilitado', 'El módulo de inventario está deshabilitado en la configuración del sistema'));
router.use((req, res, next) => {
  const permiso = req.method === 'GET' ? 'inventario.ver' : 'inventario.bajas';
  if (!tienePermiso(req.usuario?.rol || '', permiso, req.usuario?.permisosExtra)) {
    return res.status(403).json({ success: false, mensaje: 'No tiene permiso para esta acción de inventario' });
  }
  return next();
});

function db(req) { return req.prisma || prisma; }
function empresaId(req) { return req.empresa?.id ?? req.usuario?.empresaId ?? 1; }
function usuarioId(req) { return req.usuario?.id ?? null; }
const num = (v) => Number(v) || 0;
const toInt = (v) => {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
};

function errorCliente(res, err, contexto) {
  if (err && err.constructor === Error && !err.code && err.message) {
    return res.status(400).json({ success: false, mensaje: err.message });
  }
  // Errores del módulo Equipos (unidades con IMEI): traen su estado HTTP.
  if (err?.status >= 400 && err.status < 500 && err.message) {
    return res.status(err.status).json({ success: false, mensaje: err.message });
  }
  console.error(contexto, err);
  return res.status(500).json({ success: false, mensaje: 'Error interno al procesar la baja de inventario' });
}

function rangoAnio(anio) {
  const a = toInt(anio);
  if (!a) return null;
  return { gte: new Date(Date.UTC(a, 0, 1)), lt: new Date(Date.UTC(a + 1, 0, 1)) };
}

function serializar(b, numeros = new Map()) {
  return {
    ...b,
    total: num(b.total),
    items: b.items?.map((i) => ({ ...i, cantidad: num(i.cantidad), costoUnitario: num(i.costoUnitario), total: num(i.total) })),
    justificada: bi.estaJustificada(b),
    faltantes: b.estado === 'REGISTRADA' ? bi.faltantesJustificacion(b) : [],
    asientoNumero: numeros.get(b.asientoId) || null,
    asientoAnulacionNumero: numeros.get(b.asientoAnulacionId) || null,
  };
}

async function numerosAsientos(req, bajas) {
  const ids = bajas.flatMap((b) => [b.asientoId, b.asientoAnulacionId]).filter(Boolean);
  if (!ids.length) return new Map();
  const asientos = await db(req).asientos_contables.findMany({ where: { empresaId: empresaId(req), id: { in: ids } }, select: { id: true, numero: true } });
  return new Map(asientos.map((a) => [a.id, a.numero]));
}

async function datosEmpresa(req) {
  const config = await db(req).configuracion_sri.findFirst({
    where: { empresaId: empresaId(req) }, select: { razonSocial: true, ruc: true, dirMatriz: true, logoUrl: true },
  });
  return {
    razonSocial: config?.razonSocial || req.empresa?.razonSocial,
    ruc: config?.ruc || req.empresa?.ruc,
    direccion: config?.dirMatriz || req.empresa?.direccion,
    logoUrl: config?.logoUrl || null,
  };
}

async function listar(req) {
  const where = { empresaId: empresaId(req) };
  const rango = rangoAnio(req.query.anio);
  if (rango) where.fecha = rango;
  if (['REGISTRADA', 'ANULADA'].includes(req.query.estado)) where.estado = req.query.estado;
  const bajas = await db(req).bajas_inventario.findMany({
    where,
    include: { items: true, adjuntos: { select: { id: true, tipo: true } } },
    orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
    take: 1000,
  });
  const numeros = await numerosAsientos(req, bajas);
  let data = bajas.map((b) => serializar(b, numeros));
  if (req.query.justificacion === 'PENDIENTE') data = data.filter((b) => b.estado === 'REGISTRADA' && !b.justificada);
  if (req.query.justificacion === 'JUSTIFICADA') data = data.filter((b) => b.justificada);
  return { data, resumen: bi.resumenBajas(bajas) };
}

// ─── Catálogos, cuentas sugeridas y productos ────────────────────────
router.get('/opciones', async (req, res) => {
  try {
    const config = await obtenerConfiguracionSistemaOperativa(empresaId(req), db(req));
    const contabilidad = Boolean(config?.contabilidadHabilitada);
    res.json({
      success: true,
      data: {
        causas: bi.CAUSAS, destinos: bi.DESTINOS, tiposAdjunto: bi.TIPOS_ADJUNTO, contabilidad,
        equipos: Boolean(config?.equiposHabilitado),
        cuentas: contabilidad ? await bi.cuentasSugeridas({ db: db(req), empresaId: empresaId(req) }) : null,
      },
    });
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/opciones:');
  }
});

router.get('/productos', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    const where = { empresaId: empresaId(req), inventariable: true, stockActual: { gt: 0 } };
    if (q) where.OR = [{ codigoPrincipal: { contains: q, mode: 'insensitive' } }, { nombre: { contains: q, mode: 'insensitive' } }, { codigoAuxiliar: { contains: q, mode: 'insensitive' } }];
    const productos = await db(req).productos_servicios.findMany({
      where, select: { id: true, codigoPrincipal: true, nombre: true, stockActual: true, costoUnitario: true, controlSerie: true }, orderBy: { nombre: 'asc' }, take: 30,
    });
    res.json({ success: true, data: productos.map((p) => ({ ...p, stockActual: num(p.stockActual), costoUnitario: num(p.costoUnitario) })) });
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/productos:');
  }
});

// Unidades en stock (IMEI/serie) de un producto con control de serie, para
// marcar cuáles salen en la baja (módulo Equipos).
router.get('/unidades/:productoId', async (req, res) => {
  try {
    const empId = empresaId(req);
    const productoId = toInt(req.params.productoId);
    const producto = await db(req).productos_servicios.findFirst({
      where: { id: productoId, empresaId: empId }, select: { id: true, nombre: true, stockActual: true, controlSerie: true },
    });
    if (!producto) return res.status(404).json({ success: false, mensaje: 'Producto no encontrado' });
    const unidades = await db(req).equipos.findMany({
      where: { empresaId: empId, productoId, propietario: 'EMPRESA', estado: 'EN_STOCK' },
      select: {
        id: true, identificadorPrincipal: true, condicion: true, grado: true, costo: true, createdAt: true,
        idents: { select: { tipo: true, valor: true } },
      },
      orderBy: { id: 'asc' },
      take: 2000,
    });
    const stock = Math.floor(num(producto.stockActual));
    res.json({
      success: true,
      data: {
        producto: { ...producto, stockActual: num(producto.stockActual) },
        unidades: unidades.map((u) => ({ ...u, costo: u.costo == null ? null : num(u.costo) })),
        sinRegistrar: Math.max(0, stock - unidades.length),
      },
    });
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/unidades/:productoId:');
  }
});

// ─── Listado y reporte anual ─────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    res.json({ success: true, ...(await listar(req)) });
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas:');
  }
});

router.get('/reporte', async (req, res) => {
  try {
    const anio = toInt(req.query.anio) || new Date().getFullYear();
    req.query.anio = String(anio);
    const { data, resumen } = await listar(req);
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(`Bajas ${anio}`);
    ws.addRow([`Bajas de inventario ${anio}`]).font = { bold: true, size: 13 };
    ws.addRow([`Registradas: ${resumen.cantidad} por $${resumen.total.toFixed(2)} · Justificadas (deducibles): $${resumen.totalJustificado.toFixed(2)} · Pendientes de justificar (no deducibles): $${resumen.totalPendiente.toFixed(2)}`]);
    ws.addRow(['Art. 28 num. 8 RLRTI y Circular NAC-DGECCGC26-00000006: deducible con declaración juramentada ante notario o juez (representante legal, bodeguero y contador).']);
    ws.addRow([]);
    ws.addRow(['Número', 'Fecha', 'Causa', 'Destino', 'Estado', 'Total', 'Justificación', 'Faltantes', 'Declaración (fecha)', 'Notaría / juzgado', 'Beneficiario', 'RUC beneficiario', 'Asiento', 'Motivo']).font = { bold: true };
    for (const b of data) {
      ws.addRow([
        b.numero, new Date(b.fecha), bi.CAUSAS[b.causa], bi.DESTINOS[b.destino], b.estado, b.total,
        b.estado === 'ANULADA' ? 'Anulada' : b.justificada ? 'Justificada' : 'Pendiente', b.faltantes.join(', '),
        b.declaracionFecha ? new Date(b.declaracionFecha) : '', b.declaracionNotaria || '', b.beneficiarioNombre || '', b.beneficiarioRuc || '',
        b.asientoNumero || '', b.descripcion,
      ]);
    }
    const detalle = wb.addWorksheet('Detalle de productos');
    detalle.addRow(['Número', 'Fecha', 'Estado', 'Código', 'Producto', 'Cantidad', 'Costo unitario', 'Total']).font = { bold: true };
    for (const b of data) {
      for (const i of b.items) detalle.addRow([b.numero, new Date(b.fecha), b.estado, i.codigo, i.nombre, i.cantidad, i.costoUnitario, i.total]);
    }
    [ws, detalle].forEach((hoja) => hoja.columns.forEach((c) => { c.width = 16; }));
    ws.getColumn(14).width = 50;
    detalle.getColumn(5).width = 40;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Bajas-inventario-${anio}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/reporte:');
  }
});

// ─── Adjuntos (rutas fijas antes de /:id) ────────────────────────────
router.get('/adjuntos/:aid', async (req, res) => {
  try {
    const a = await db(req).bajas_inventario_adjuntos.findFirst({ where: { id: toInt(req.params.aid), empresaId: empresaId(req) } });
    if (!a) return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
    res.setHeader('Content-Type', a.mime);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(a.nombre)}"`);
    res.send(Buffer.from(a.contenido));
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/adjuntos/:id:');
  }
});

router.delete('/adjuntos/:aid', async (req, res) => {
  try {
    const a = await db(req).bajas_inventario_adjuntos.findFirst({ where: { id: toInt(req.params.aid), empresaId: empresaId(req) }, select: { id: true } });
    if (!a) return res.status(404).json({ success: false, mensaje: 'Archivo no encontrado' });
    await db(req).bajas_inventario_adjuntos.delete({ where: { id: a.id } });
    res.json({ success: true });
  } catch (err) {
    errorCliente(res, err, 'DELETE /inventario/bajas/adjuntos/:id:');
  }
});

// ─── Registro ────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const r = await bi.registrarBaja({ db: db(req), empresaId: empresaId(req), body: req.body || {}, usuarioId: usuarioId(req) });
    res.status(201).json({
      success: true,
      mensaje: `Baja ${r.baja.numero} registrada por $${num(r.baja.total).toFixed(2)}${r.asiento ? ` — asiento ${r.asiento.numero}` : ''}`,
      data: r,
    });
  } catch (err) {
    errorCliente(res, err, 'POST /inventario/bajas:');
  }
});

async function cargarBaja(req) {
  const baja = await db(req).bajas_inventario.findFirst({
    where: { id: toInt(req.params.id), empresaId: empresaId(req) },
    include: {
      items: { orderBy: { id: 'asc' } },
      adjuntos: { select: { id: true, tipo: true, nombre: true, mime: true, tamano: true, descripcion: true, createdAt: true }, orderBy: { id: 'asc' } },
    },
  });
  if (!baja) return null;
  return serializar(baja, await numerosAsientos(req, [baja]));
}

router.get('/:id', async (req, res) => {
  try {
    const baja = await cargarBaja(req);
    if (!baja) return res.status(404).json({ success: false, mensaje: 'Baja de inventario no encontrada' });
    const cuentaGasto = baja.cuentaGastoId
      ? await db(req).plan_cuentas.findFirst({ where: { id: baja.cuentaGastoId, empresaId: empresaId(req) }, select: { codigo: true, nombre: true } })
      : null;
    res.json({ success: true, data: { ...baja, cuentaGasto } });
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/:id:');
  }
});

router.get('/:id/acta', async (req, res) => {
  try {
    const baja = await cargarBaja(req);
    if (!baja) return res.status(404).json({ success: false, mensaje: 'Baja de inventario no encontrada' });
    enviarActaBajaInventarioPdf({ empresa: await datosEmpresa(req), baja }, res);
  } catch (err) {
    errorCliente(res, err, 'GET /inventario/bajas/:id/acta:');
  }
});

router.put('/:id/justificacion', async (req, res) => {
  try {
    await bi.actualizarJustificacion({ db: db(req), empresaId: empresaId(req), bajaId: toInt(req.params.id), body: req.body || {} });
    const baja = await cargarBaja(req);
    res.json({
      success: true,
      mensaje: baja.justificada ? `Baja ${baja.numero} justificada: la pérdida queda respaldada como deducible` : `Datos guardados; falta: ${baja.faltantes.join(', ')}`,
      data: baja,
    });
  } catch (err) {
    errorCliente(res, err, 'PUT /inventario/bajas/:id/justificacion:');
  }
});

router.post('/:id/anular', async (req, res) => {
  try {
    const r = await bi.anularBaja({
      db: db(req), empresaId: empresaId(req), bajaId: toInt(req.params.id), motivo: req.body?.motivo, fecha: req.body?.fecha, usuarioId: usuarioId(req),
    });
    res.json({ success: true, mensaje: `Baja ${r.baja.numero} anulada; stock devuelto${r.asiento ? ` y asiento de reverso ${r.asiento.numero}` : ''}`, data: r });
  } catch (err) {
    errorCliente(res, err, 'POST /inventario/bajas/:id/anular:');
  }
});

router.post('/:id/adjuntos', (req, res, next) => {
  conContextoSubida(upload.single('archivo'))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, mensaje: err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 5 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  try {
    const empId = empresaId(req);
    const baja = await db(req).bajas_inventario.findFirst({ where: { id: toInt(req.params.id), empresaId: empId }, select: { id: true } });
    if (!baja) return res.status(404).json({ success: false, mensaje: 'Baja de inventario no encontrada' });
    if (!req.file) throw new Error('Seleccione un archivo');
    if (!MIME_PERMITIDOS.includes(req.file.mimetype)) throw new Error('Solo se aceptan PDF o imágenes (JPG, PNG, WEBP)');
    const tipo = bi.TIPOS_ADJUNTO[req.body?.tipo] ? req.body.tipo : 'OTRO';
    const total = await db(req).bajas_inventario_adjuntos.count({ where: { bajaId: baja.id } });
    if (total >= MAX_ADJUNTOS_POR_BAJA) throw new Error(`Máximo ${MAX_ADJUNTOS_POR_BAJA} archivos por baja`);
    const adjunto = await db(req).bajas_inventario_adjuntos.create({
      data: {
        empresaId: empId, bajaId: baja.id, tipo, nombre: String(req.file.originalname || 'archivo').slice(0, 200), mime: req.file.mimetype,
        tamano: req.file.size, contenido: req.file.buffer, descripcion: req.body?.descripcion ? String(req.body.descripcion).trim().slice(0, 200) : null,
        usuarioId: usuarioId(req),
      },
      select: { id: true, tipo: true, nombre: true, mime: true, tamano: true, descripcion: true, createdAt: true },
    });
    res.status(201).json({ success: true, data: adjunto });
  } catch (err) {
    errorCliente(res, err, 'POST /inventario/bajas/:id/adjuntos:');
  }
});

module.exports = router;
