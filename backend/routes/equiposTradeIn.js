const conContextoSubida = require('../utils/subidaConContexto');
// ====================================
// routes/equiposTradeIn.js — AELA
// Módulo Equipos, fase 4: trade-in (equipo usado recibido como parte de pago).
// La lógica vive en utils/equiposTradeIn.js; la aplicación en la venta está
// en routes/facturas.js (líneas de pago con tradeInId).
// ====================================
const express = require('express');
const router  = express.Router();
const multer  = require('multer');
const prisma  = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { soloMediumOPro } = require('../middleware/edition');
const eq = require('../utils/equipos');
const ti = require('../utils/equiposTradeIn');
const { enviarActaTradeInPdf } = require('../utils/pdfTradeIn');
const { REVISION_TRADEIN } = ti;

const subirFoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: ti.MAX_FOTO_BYTES } });

router.use(proteger);
router.use(requiereModulo('equiposHabilitado'));
router.use((req, res, next) => {
  if (req.configuracionSistema?.equiposOpciones?.tradeInHabilitado === false) {
    return res.status(403).json({ success: false, mensaje: 'El trade-in está desactivado en la configuración del módulo Equipos' });
  }
  next();
});

const P_VER     = ['tradein.aprobar', 'equipos.ver', 'equipos.gestionar'];
const P_APROBAR = 'tradein.aprobar';
// Quien cobra (POS o factura) consulta el saldo del cliente para aplicarlo.
const P_VENTA   = ['tradein.aprobar', 'equipos.gestionar', 'facturacion.emitir', 'pos.usar'];

function responderError(res, error, contexto) {
  if (error instanceof eq.ErrorEquipos) {
    return res.status(error.status).json({ success: false, mensaje: error.message });
  }
  if (error?.status && error.status < 500) {
    return res.status(error.status).json({ success: false, mensaje: error.message });
  }
  if (error?.code === 'P2002') {
    return res.status(409).json({ success: false, mensaje: 'Otro usuario registró un trade-in al mismo tiempo, o el IMEI ya existe. Intente de nuevo.' });
  }
  console.error(contexto, error);
  return res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación' });
}

const idParam = (valor) => {
  const id = parseInt(valor, 10);
  if (!Number.isInteger(id) || id <= 0) throw new eq.ErrorEquipos('Id no válido');
  return id;
};

// Datos para la lista y el detalle: cliente, equipo, saldo (del anticipo).
async function completar(db, empresaId, lista) {
  const ids = (campo) => [...new Set(lista.map((t) => t[campo]).filter(Boolean))];
  const [clientes, equipos, anticipos, productos] = await Promise.all([
    db.clientes.findMany({ where: { id: { in: ids('clienteId') }, empresaId }, select: { id: true, razonSocial: true, identificacion: true, telefono: true, email: true, direccion: true } }),
    db.equipos.findMany({ where: { id: { in: ids('equipoId') }, empresaId }, select: { id: true, identificadorPrincipal: true, marca: true, modelo: true, estado: true, condicion: true, grado: true, identificadores: true, atributos: true, costo: true, costoReparaciones: true } }),
    db.anticipos_cliente.findMany({ where: { id: { in: ids('anticipoId') }, empresaId }, select: { id: true, numero: true, saldoPendiente: true, monto: true, anulado: true } }),
    db.productos_servicios.findMany({ where: { id: { in: ids('productoId') }, empresaId }, select: { id: true, codigoPrincipal: true, nombre: true } }),
  ]);
  const mapa = (arr) => new Map(arr.map((x) => [x.id, x]));
  const [mc, me, ma, mp] = [mapa(clientes), mapa(equipos), mapa(anticipos), mapa(productos)];
  return lista.map((t) => {
    const anticipo = ma.get(t.anticipoId) || null;
    return {
      ...t,
      cliente: mc.get(t.clienteId) || null,
      equipo: me.get(t.equipoId) || null,
      producto: mp.get(t.productoId) || null,
      anticipo,
      saldo: anticipo && !anticipo.anulado ? Number(anticipo.saldoPendiente) : 0,
    };
  });
}

// GET /api/trade-in/opciones — lista de revisión, declaración y si se puede
// emitir la liquidación de compra.
router.get('/opciones', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const opciones = req.configuracionSistema?.equiposOpciones || {};
    await eq.asegurarTiposBase(prisma, empresaId);
    const [productos, tipos] = await Promise.all([
      prisma.productos_servicios.findMany({
        where: { empresaId, controlSerie: true, activo: true },
        select: { id: true, codigoPrincipal: true, nombre: true, equipoTipoId: true, precioUnitario: true, stockActual: true },
        orderBy: { nombre: 'asc' },
      }),
      prisma.equipos_tipos.findMany({
        where: { empresaId, activo: true },
        select: { id: true, nombre: true, plantilla: true, identificadores: true, atributos: true },
      }),
    ]);
    res.json({
      success: true,
      data: {
        revision: REVISION_TRADEIN,
        textoDeclaracion: opciones.textoDeclaracionTradeIn || ti.TEXTO_DECLARACION_DEFAULT,
        liquidacionesHabilitadas: Boolean(req.configuracionSistema?.liquidacionesHabilitadas),
        productos,
        tipos,
      },
    });
  } catch (error) {
    responderError(res, error, 'GET /trade-in/opciones:');
  }
});

// GET /api/trade-in?estado=REGISTRADO|APLICADO|ANULADO&q=
router.get('/', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const where = { empresaId };
    if (['REGISTRADO', 'APLICADO', 'ANULADO'].includes(req.query.estado)) where.estado = req.query.estado;
    const q = String(req.query.q || '').trim();
    if (q) {
      const [clientes, equipoId] = await Promise.all([
        prisma.clientes.findMany({
          where: { empresaId, OR: [{ razonSocial: { contains: q, mode: 'insensitive' } }, { identificacion: { contains: q } }] },
          select: { id: true }, take: 200,
        }),
        eq.buscarPorIdentificador(prisma, empresaId, q),
      ]);
      const or = [];
      if (clientes.length) or.push({ clienteId: { in: clientes.map((c) => c.id) } });
      if (equipoId) or.push({ equipoId });
      if (/^\d+$/.test(q)) or.push({ numero: Number(q) });
      if (!or.length) return res.json({ success: true, data: [] });
      where.OR = or;
    }
    const lista = await prisma.equipos_tradein.findMany({
      where, orderBy: { numero: 'desc' }, take: 300,
      select: { id: true, numero: true, fecha: true, clienteId: true, equipoId: true, productoId: true, anticipoId: true, valorAcordado: true, estado: true, destino: true, liquidacionId: true },
    });
    res.json({ success: true, data: await completar(prisma, empresaId, lista) });
  } catch (error) {
    responderError(res, error, 'GET /trade-in:');
  }
});

// GET /api/trade-in/pendientes?identificacion= — saldos que el cliente puede
// usar como pago (POS / nueva factura).
router.get('/pendientes', autorizarPermiso(P_VENTA), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const identificacion = String(req.query.identificacion || '').trim();
    if (!identificacion || identificacion === '9999999999999') return res.json({ success: true, data: [] });
    const clientes = await prisma.clientes.findMany({ where: { empresaId, identificacion }, select: { id: true } });
    if (!clientes.length) return res.json({ success: true, data: [] });
    const lista = await prisma.equipos_tradein.findMany({
      where: { empresaId, clienteId: { in: clientes.map((c) => c.id) }, estado: 'REGISTRADO' },
      orderBy: { numero: 'asc' },
      select: { id: true, numero: true, fecha: true, clienteId: true, equipoId: true, productoId: true, anticipoId: true, valorAcordado: true, estado: true },
    });
    const data = (await completar(prisma, empresaId, lista)).filter((t) => t.saldo > 0.009).map((t) => ({
      tipo: 'TRADEIN', clave: `TI-${t.id}`,
      id: t.id, numero: t.numero, fecha: t.fecha, saldo: t.saldo, valorAcordado: Number(t.valorAcordado),
      equipo: t.equipo ? `${t.equipo.modelo || t.producto?.nombre || 'Equipo'} — ${t.equipo.identificadorPrincipal}` : null,
    }));
    // 2026-12-20: también los anticipos del cliente con saldo (p. ej. el que
    // dejó al recibir su equipo en el taller). Se aplican igual: forma de
    // pago SRI 15, compensación. Los de trade-in van arriba por su trade-in.
    const anticiposCliente = await prisma.anticipos_cliente.findMany({
      where: { empresaId, clienteId: { in: clientes.map((c) => c.id) }, anulado: false, saldoPendiente: { gt: 0 }, NOT: { metodoPago: 'tradein' } },
      orderBy: { id: 'asc' },
      select: { id: true, numero: true, fecha: true, saldoPendiente: true, monto: true, ordenServicioId: true },
    });
    const ordenes = await prisma.ordenes_servicio.findMany({
      where: { empresaId, id: { in: anticiposCliente.map((a) => a.ordenServicioId).filter(Boolean) } },
      select: { id: true, numero: true },
    });
    const numeroOrden = Object.fromEntries(ordenes.map((o) => [o.id, o.numero]));
    for (const a of anticiposCliente) {
      data.push({
        tipo: 'ANTICIPO', clave: `ANT-${a.id}`, anticipoId: a.id, numero: a.numero, fecha: a.fecha,
        saldo: Number(a.saldoPendiente), monto: Number(a.monto),
        ordenServicioId: a.ordenServicioId || null, ordenNumero: numeroOrden[a.ordenServicioId] || null,
      });
    }
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /trade-in/pendientes:');
  }
});

async function detalle(empresaId, id) {
  const t = await prisma.equipos_tradein.findFirst({ where: { id, empresaId } });
  if (!t) throw new eq.ErrorEquipos('Trade-in no encontrado', 404);
  const [completo] = await completar(prisma, empresaId, [t]);
  const [cobros, liquidacion, fotos, usuario] = await Promise.all([
    prisma.cobros_cliente.findMany({
      where: { empresaId, tradeInId: id },
      orderBy: { id: 'asc' },
      select: { id: true, numero: true, fecha: true, monto: true, anulado: true, facturaId: true },
    }),
    t.liquidacionId
      ? prisma.liquidaciones_compra.findFirst({ where: { id: t.liquidacionId, empresaId }, select: { id: true, numeroLiquidacion: true, estadoSri: true, anulada: true, importeTotal: true } })
      : null,
    prisma.equipos_tradein_fotos.findMany({ where: { tradeInId: id, empresaId }, orderBy: { id: 'asc' }, select: { id: true, nombre: true, createdAt: true } }),
    t.usuarioId ? prisma.usuarios.findFirst({ where: { id: t.usuarioId }, select: { nombre: true } }) : null,
  ]);
  const facturas = cobros.length
    ? await prisma.facturas.findMany({ where: { id: { in: [...new Set(cobros.map((c) => c.facturaId))] }, empresaId }, select: { id: true, numeroFactura: true } })
    : [];
  const numFactura = new Map(facturas.map((f) => [f.id, f.numeroFactura]));
  return {
    ...completo,
    usuarioNombre: usuario?.nombre || null,
    aplicaciones: cobros.map((c) => ({ ...c, monto: Number(c.monto), numeroFactura: numFactura.get(c.facturaId) || null })),
    liquidacion,
    fotos,
  };
}

// GET /api/trade-in/fotos/:fid — la imagen (antes de /:id para no chocar).
router.get('/fotos/:fid', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const f = await prisma.equipos_tradein_fotos.findFirst({ where: { id: idParam(req.params.fid), empresaId: req.empresa.id } });
    if (!f) throw new eq.ErrorEquipos('Foto no encontrada', 404);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(f.contenido));
  } catch (error) {
    responderError(res, error, 'GET /trade-in/fotos/:fid:');
  }
});

router.delete('/fotos/:fid', autorizarPermiso(P_APROBAR), async (req, res) => {
  try {
    const r = await prisma.equipos_tradein_fotos.deleteMany({ where: { id: idParam(req.params.fid), empresaId: req.empresa.id } });
    if (!r.count) throw new eq.ErrorEquipos('Foto no encontrada', 404);
    res.json({ success: true });
  } catch (error) {
    responderError(res, error, 'DELETE /trade-in/fotos/:fid:');
  }
});

// GET /api/trade-in/:id
router.get('/:id', autorizarPermiso(P_VER), async (req, res) => {
  try {
    res.json({ success: true, data: await detalle(req.empresa.id, idParam(req.params.id)) });
  } catch (error) {
    responderError(res, error, 'GET /trade-in/:id:');
  }
});

// POST /api/trade-in — registra el trade-in (equipo al stock + saldo del cliente).
router.post('/', autorizarPermiso(P_APROBAR), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const textoDeclaracion = req.configuracionSistema?.equiposOpciones?.textoDeclaracionTradeIn || null;
    const creado = await prisma.$transaction(
      (tx) => ti.registrarTradeIn(tx, { empresaId, usuarioId: req.usuario.id, datos: req.body || {}, textoDeclaracion }),
      { maxWait: 10000, timeout: 30000 },
    );
    res.status(201).json({
      success: true,
      data: { id: creado.id, numero: creado.numero, equipoId: creado.equipoId },
      mensaje: `Trade-in N.° ${creado.numero} registrado: el equipo entró al stock y el cliente tiene $${Number(creado.valorAcordado).toFixed(2)} a favor`,
    });
  } catch (error) {
    responderError(res, error, 'POST /trade-in:');
  }
});

// POST /api/trade-in/:id/anular { motivo }
router.post('/:id/anular', autorizarPermiso(P_APROBAR), async (req, res) => {
  try {
    const id = idParam(req.params.id);
    await prisma.$transaction(
      (tx) => ti.anularTradeIn(tx, { empresaId: req.empresa.id, id, motivo: req.body?.motivo, usuarioId: req.usuario.id }),
      { maxWait: 10000, timeout: 30000 },
    );
    res.json({ success: true, mensaje: 'Trade-in anulado: el equipo salió del stock y se reversó el saldo del cliente' });
  } catch (error) {
    responderError(res, error, 'POST /trade-in/:id/anular:');
  }
});

// GET /api/trade-in/:id/acta — acta en PDF.
router.get('/:id/acta', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const t = await detalle(empresaId, idParam(req.params.id));
    const config = await prisma.configuracion_sri.findFirst({
      where: { empresaId }, select: { razonSocial: true, ruc: true, dirMatriz: true, logoUrl: true },
    });
    const empresa = {
      razonSocial: config?.razonSocial || req.empresa?.razonSocial,
      ruc: config?.ruc || req.empresa?.ruc,
      direccion: config?.dirMatriz || req.empresa?.direccion,
      logoUrl: config?.logoUrl || null,
    };
    enviarActaTradeInPdf({ empresa, tradeIn: t, cliente: t.cliente, equipo: t.equipo, producto: t.producto, liquidacion: t.liquidacion }, res);
  } catch (error) {
    responderError(res, error, 'GET /trade-in/:id/acta:');
  }
});

// Fotos del equipo recibido (reducidas en el navegador antes de subir).
router.post('/:id/fotos', autorizarPermiso(P_APROBAR), (req, res, next) => {
  conContextoSubida(subirFoto.single('foto'))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, mensaje: err.code === 'LIMIT_FILE_SIZE' ? 'La foto supera 6 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  try {
    // req.prisma explícito: multer corta el contexto del cliente por empresa.
    const db = req.prisma || prisma;
    const foto = await ti.guardarFotoTradeIn(db, {
      empresaId: req.empresa.id, tradeInId: idParam(req.params.id), archivo: req.file, usuarioId: req.usuario.id,
    });
    res.status(201).json({ success: true, data: foto });
  } catch (error) {
    responderError(res, error, 'POST /trade-in/:id/fotos:');
  }
});

// POST /api/trade-in/:id/liquidacion — emite la liquidación de compra (tipo
// 03) como respaldo, cuando quien entrega el equipo no tiene RUC. Usa el
// módulo existente; la liquidación no genera asiento propio.
// ⚠️ Tarifa 0 % y forma de pago 15 (compensación): validar con el contador.
router.post('/:id/liquidacion',
  autorizarPermiso(P_APROBAR),
  autorizarPermiso('liquidaciones.gestionar'),
  soloMediumOPro,
  requiereModulo('liquidacionesHabilitadas'),
  async (req, res) => {
    try {
      const empresaId = req.empresa.id;
      const id = idParam(req.params.id);
      const t = await detalle(empresaId, id);
      if (t.estado === 'ANULADO') throw new eq.ErrorEquipos('El trade-in está anulado', 409);
      if (t.liquidacion && !t.liquidacion.anulada) throw new eq.ErrorEquipos(`Ya se emitió la liquidación ${t.liquidacion.numeroLiquidacion}`, 409);
      const cli = t.cliente;
      if (!cli) throw new eq.ErrorEquipos('Cliente no encontrado', 404);
      const cliente = await prisma.clientes.findFirst({ where: { id: cli.id, empresaId }, select: { tipoIdentificacion: true } });
      if (cliente?.tipoIdentificacion === '04') {
        throw new eq.ErrorEquipos('Quien entrega el equipo tiene RUC: debe emitir su propia factura o nota de venta; no corresponde liquidación de compra');
      }
      const { emitirLiquidacionCompra } = require('./liquidacionesCompra');
      const valor = Number(t.valorAcordado);
      const descripcion = `Equipo usado ${t.equipo?.marca ? `${t.equipo.marca} ` : ''}${t.equipo?.modelo || t.producto?.nombre || ''} — ${t.equipo?.identificadorPrincipal || ''} (trade-in N.° ${t.numero})`.replace(/\s+/g, ' ').trim();
      const liq = await emitirLiquidacionCompra({
        empresaId,
        usuarioId: req.usuario.id,
        tradeInId: id,
        datos: {
          tipoIdentificacionProveedor: cliente?.tipoIdentificacion || '05',
          identificacionProveedor: cli.identificacion,
          razonSocialProveedor: cli.razonSocial,
          direccionProveedor: cli.direccion || undefined,
          detalles: [{
            codigoPrincipal: t.producto?.codigoPrincipal || 'USADO',
            descripcion: descripcion.slice(0, 300),
            cantidad: 1,
            precioUnitario: valor,
            descuento: 0,
            ivaPorcentaje: 0,
            porcentajeIva: 0,
          }],
          pagos: [{ formaPago: '15', total: valor.toFixed(2) }],
          observaciones: `Respaldo del trade-in N.° ${t.numero}: equipo recibido como parte de pago`,
        },
      });
      await prisma.equipos_tradein.update({ where: { id }, data: { liquidacionId: liq.id } });
      res.status(201).json({ success: true, data: { id: liq.id, numeroLiquidacion: liq.numeroLiquidacion }, mensaje: `Liquidación de compra ${liq.numeroLiquidacion} emitida (enviando al SRI…)` });
    } catch (error) {
      if (/configuración SRI/i.test(error?.message || '')) return res.status(400).json({ success: false, mensaje: error.message });
      responderError(res, error, 'POST /trade-in/:id/liquidacion:');
    }
  });

module.exports = router;
