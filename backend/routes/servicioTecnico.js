const conContextoSubida = require('../utils/subidaConContexto');
// ====================================
// routes/servicioTecnico.js — AELA
// Taller del módulo Equipos y Servicio Técnico: órdenes de servicio
// (recepción → diagnóstico → presupuesto/aprobación → reparación → listo →
// entrega). El cobro NO se reimplementa: el frontend lleva los ítems al POS
// (igual que "Cobrar mesa" en routes/mesas.js) y, emitida la venta, enlaza el
// documento con POST /ordenes/:id/entregar.
// ====================================
const express = require('express');
const router  = express.Router();
const prisma  = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { tienePermiso } = require('../utils/roles');
const { cifrar, descifrar } = require('../utils/cifrado');
const eq = require('../utils/equipos');
const taller = require('../utils/taller');
const anticipos = require('../utils/anticiposCliente');
const { avisarClienteEnSegundoPlano, urlOrden } = require('../utils/avisosCliente');
const { notificar, notificarPorPermiso, notificarSeguro, destinatariosConPermiso } = require('../utils/notificaciones');
const multer = require('multer');
const QRCode = require('qrcode');

const subirFoto = multer({ storage: multer.memoryStorage(), limits: { fileSize: taller.MAX_FOTO_BYTES } });

router.use(proteger);
router.use(requiereModulo('equiposHabilitado'));
// El taller es una opción dentro del módulo (equiposOpciones.tallerHabilitado).
router.use((req, res, next) => {
  if (req.configuracionSistema?.equiposOpciones?.tallerHabilitado === false) {
    return res.status(403).json({ success: false, mensaje: 'El taller (órdenes de servicio) está desactivado en la configuración del módulo' });
  }
  next();
});

const P_VER       = ['servicio.recepcion', 'servicio.tecnico', 'servicio.entregar', 'equipos.gestionar'];
const P_RECEPCION = 'servicio.recepcion';
const P_EDITAR    = ['servicio.recepcion', 'servicio.tecnico'];
const P_TECNICO   = 'servicio.tecnico';
const P_ENTREGAR  = 'servicio.entregar';
// Bodega: entrega/devolución de repuestos al técnico (mueve el inventario).
const P_BODEGA    = ['inventario.gestionar', 'equipos.gestionar'];
// Anticipo del cliente (2026-12-20): lo cobra quien recibe o quien entrega.
const P_ANTICIPO  = ['servicio.recepcion', 'servicio.entregar'];

function responderError(res, error, contexto) {
  if (error instanceof eq.ErrorEquipos || error instanceof anticipos.ErrorAnticipo) {
    return res.status(error.status).json({ success: false, mensaje: error.message });
  }
  if (error?.code === 'P2002') {
    return res.status(409).json({ success: false, mensaje: 'Conflicto al guardar: intente de nuevo' });
  }
  console.error(contexto, error);
  return res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación' });
}

const idParam = (req) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) throw new eq.ErrorEquipos('Id no válido');
  return id;
};

function fechaOpcional(valor, etiqueta) {
  if (valor === undefined) return undefined;
  if (valor === null || valor === '') return null;
  const f = new Date(valor);
  if (Number.isNaN(f.getTime())) throw new eq.ErrorEquipos(`${etiqueta} no válida`);
  return f;
}

function texto(valor, max) {
  if (valor === undefined) return undefined;
  const s = String(valor ?? '').trim().slice(0, max);
  return s || null;
}

// Nunca se devuelve la clave de desbloqueo en listados ni en el detalle.
function publicarOrden(orden) {
  if (!orden) return orden;
  const { claveDesbloqueo, ...resto } = orden;
  const items = Array.isArray(orden.items) ? orden.items : [];
  const fotos = orden._count?.fotos;
  delete resto._count;
  return {
    ...resto,
    items,
    recibidoEn: orden.recibidoEn || orden.createdAt,
    tieneClave: Boolean(claveDesbloqueo),
    totales: taller.totalesOrden(items),
    itemsCobro: taller.itemsParaCobro({ ...orden, items }),
    ...(fotos !== undefined ? { totalFotos: fotos } : {}),
  };
}

// Próximo mantenimiento al entregar (fase 5). undefined = no se toca.
// body.proximoMantenimiento: fecha (aaaa-mm-dd), '' / null = no agendar;
// si no viene, en órdenes de MANTENIMIENTO se usa la opción de meses.
function proximoMantenimientoAlEntregar(orden, body = {}, opciones = {}, ahora = new Date()) {
  if (orden.equipo?.propietario !== 'CLIENTE') return undefined;
  if (Object.prototype.hasOwnProperty.call(body, 'proximoMantenimiento')) {
    const v = body.proximoMantenimiento;
    if (v === null || v === '') return null;
    const f = new Date(v);
    if (Number.isNaN(f.getTime())) throw new eq.ErrorEquipos('Fecha del próximo mantenimiento no válida');
    if (f.getTime() < ahora.getTime() - 86400000) throw new eq.ErrorEquipos('El próximo mantenimiento no puede ser una fecha pasada');
    return f;
  }
  if (orden.tipo !== 'MANTENIMIENTO' || orden.estado === 'NO_REPARADO') return undefined;
  const meses = Number(opciones?.mesesMantenimientoPreventivo ?? 6);
  if (!(meses > 0)) return undefined;
  return eq.sumarMeses(ahora, meses);
}

// Estado al que vuelve el equipo cuando sale del taller.
function estadoEquipoAlSalir(equipo) {
  if (equipo.propietario === 'CLIENTE') return 'ENTREGADO';
  if (equipo.fechaVenta) return 'VENDIDO';
  return 'EN_STOCK';
}

const INCLUDE_ORDEN = {
  cliente: { select: { id: true, razonSocial: true, identificacion: true, tipoIdentificacion: true, telefono: true, email: true, direccion: true } },
  equipo: {
    select: {
      id: true, identificadorPrincipal: true, identificadores: true, atributos: true, marca: true, modelo: true,
      propietario: true, condicion: true, estado: true, garantiaHasta: true, fechaVenta: true, compraId: true, productoId: true,
      proximoMantenimiento: true,
      tipo: { select: { id: true, nombre: true, identificadores: true, plantilla: true } },
    },
  },
  _count: { select: { fotos: true } },
};

// GET /api/servicio-tecnico/resumen — conteo por estado y equipos abandonados.
router.get('/resumen', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const grupos = await prisma.ordenes_servicio.groupBy({
      by: ['estado'],
      where: { empresaId, estado: { notIn: eq.ESTADOS_ORDEN_CERRADOS } },
      _count: { _all: true },
    });
    const dias = req.configuracionSistema?.equiposOpciones?.diasAbandono || 90;
    const limite = new Date(Date.now() - dias * 86400000);
    const abandonados = await prisma.ordenes_servicio.count({
      where: { empresaId, estado: { in: ['LISTO', 'NO_REPARADO'] }, OR: [{ listoEn: { lt: limite } }, { listoEn: null, updatedAt: { lt: limite } }] },
    });
    res.json({
      success: true,
      data: {
        porEstado: Object.fromEntries(grupos.map((g) => [g.estado, g._count._all])),
        abandonados,
        diasAbandono: dias,
      },
    });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/resumen:');
  }
});

// GET /api/servicio-tecnico/tecnicos — usuarios que pueden ser asignados.
router.get('/tecnicos', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const usuarios = await prisma.usuarios.findMany({
      where: { empresaId: req.empresa.id, activo: true },
      select: { id: true, nombre: true, rol: true, permisosExtra: true },
      orderBy: { nombre: 'asc' },
    });
    const tecnicos = usuarios
      .filter((u) => tienePermiso(u.rol, P_TECNICO, Array.isArray(u.permisosExtra) ? u.permisosExtra : []))
      .map(({ id, nombre, rol }) => ({ id, nombre, rol }));
    res.json({ success: true, data: tecnicos });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/tecnicos:');
  }
});

// GET /api/servicio-tecnico/ordenes?estado=&abiertas=1&q=&tecnicoId=
router.get('/ordenes', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const where = { empresaId };
    if (eq.ESTADOS_ORDEN.includes(req.query.estado)) where.estado = req.query.estado;
    else if (req.query.abiertas === '1') where.estado = { notIn: eq.ESTADOS_ORDEN_CERRADOS };
    if (req.query.tecnicoId) where.tecnicoId = parseInt(req.query.tecnicoId, 10) || -1;
    if (req.query.equipoId) where.equipoId = parseInt(req.query.equipoId, 10) || -1;
    const q = String(req.query.q || '').trim();
    if (q) {
      const numero = /^\d+$/.test(q) ? parseInt(q, 10) : null;
      where.OR = [
        ...(numero ? [{ numero }] : []),
        { cliente: { razonSocial: { contains: q, mode: 'insensitive' } } },
        { cliente: { identificacion: { contains: q } } },
        { equipo: { identificadorPrincipal: { contains: q.toUpperCase().replace(/\s/g, '') } } },
        { equipo: { modelo: { contains: q, mode: 'insensitive' } } },
      ];
    }
    const take = Math.min(300, Math.max(1, parseInt(req.query.limite, 10) || 200));
    const ordenes = await prisma.ordenes_servicio.findMany({
      where,
      include: INCLUDE_ORDEN,
      orderBy: [{ createdAt: 'desc' }],
      take,
    });
    const tecnicos = await prisma.usuarios.findMany({
      where: { id: { in: [...new Set(ordenes.map((o) => o.tecnicoId).filter(Boolean))] } },
      select: { id: true, nombre: true },
    });
    const nombre = Object.fromEntries(tecnicos.map((t) => [t.id, t.nombre]));
    res.json({ success: true, data: ordenes.map((o) => ({ ...publicarOrden(o), tecnicoNombre: nombre[o.tecnicoId] || null })) });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/ordenes:');
  }
});

// GET /api/servicio-tecnico/ordenes/:id
// ─── Avisos del taller (2026-12-20) ──────────────────────────────────────────
// Bodega recibe qué repuestos entregar al técnico y cuáles pedir; el técnico,
// las órdenes que le asignan y los repuestos que llegaron.
const P_AVISO_BODEGA = ['inventario.gestionar', 'equipos.gestionar'];
const cant = (n) => Number(Number(n || 0).toFixed(3));

async function avisarRepuestos(db, { empresaId, orden, avisos, actorId, tecnicoNombre = null, correo = false }) {
  for (const a of avisos) {
    const it = a.item;
    // Bodega puede no tener permisos del taller: va a la lista de repuestos.
    const enlace = '/servicio-tecnico/repuestos';
    if (a.tipo === 'ENTREGAR') {
      await notificarPorPermiso(db, {
        empresaId, permisos: P_AVISO_BODEGA, excluir: [actorId], tipo: 'REPUESTO_ENTREGAR', enlace,
        clave: `REP-${orden.id}-${it.uid}-ENTREGAR`,
        titulo: `Entregar repuesto — orden N.° ${orden.numero}`,
        mensaje: `${cant(it.cantidad)} × ${it.descripcion}${it.codigoPrincipal ? ` (${it.codigoPrincipal})` : ''} · stock ${cant(a.abastecimiento.stock)}${tecnicoNombre ? ` · para ${tecnicoNombre}` : ''}`,
      });
    } else {
      await notificarPorPermiso(db, {
        empresaId, permisos: P_AVISO_BODEGA, excluir: [actorId], tipo: 'REPUESTO_PEDIR', enlace, correo,
        clave: `REP-${orden.id}-${it.uid}-PEDIR`,
        titulo: `Pedir repuesto — orden N.° ${orden.numero}`,
        mensaje: `${cant(it.cantidad)} × ${it.descripcion} · ${a.abastecimiento.estado === 'SIN_STOCK' ? `sin stock suficiente (hay ${cant(a.abastecimiento.stock)})` : 'no está registrado en productos'}`,
      });
    }
  }
}

async function avisarTecnicoAsignado(db, { empresaId, orden, tecnicoId, actorId }) {
  if (!tecnicoId || tecnicoId === actorId) return 0;
  return notificar(db, {
    empresaId, usuarios: [tecnicoId], tipo: 'ORDEN_ASIGNADA', enlace: `/servicio-tecnico/${orden.id}`,
    clave: `ORD-${orden.id}-TEC-${tecnicoId}`,
    titulo: `Orden N.° ${orden.numero} asignada a usted`,
    mensaje: String(orden.fallaReportada || '').slice(0, 200),
  });
}

// GET /api/servicio-tecnico/repuestos-pendientes — lo que bodega debe
// entregar o pedir en las órdenes abiertas.
router.get('/repuestos-pendientes', autorizarPermiso([...P_VER, ...P_AVISO_BODEGA]), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const ordenes = await prisma.ordenes_servicio.findMany({
      where: { empresaId, estado: { notIn: eq.ESTADOS_ORDEN_CERRADOS } },
      select: { id: true, numero: true, estado: true, items: true, tecnicoId: true, cliente: { select: { razonSocial: true } } },
      orderBy: { numero: 'asc' },
      take: 500,
    });
    const tecnicos = await prisma.usuarios.findMany({
      where: { id: { in: [...new Set(ordenes.map((o) => o.tecnicoId).filter(Boolean))] } }, select: { id: true, nombre: true },
    });
    const nombre = Object.fromEntries(tecnicos.map((t) => [t.id, t.nombre]));
    const filas = [];
    for (const o of ordenes) {
      const items = Array.isArray(o.items) ? o.items : [];
      const ab = await taller.abastecimientoRepuestos(prisma, empresaId, items);
      for (const it of items) {
        if (it?.tipo !== 'REPUESTO' || it.bodega || !ab[it.uid]) continue;
        if (ab[it.uid].estado === 'NO_INVENTARIABLE') continue;
        filas.push({
          ordenId: o.id, numero: o.numero, estadoOrden: o.estado, cliente: o.cliente?.razonSocial || '', tecnico: nombre[o.tecnicoId] || null,
          uid: it.uid, descripcion: it.descripcion, codigoPrincipal: it.codigoPrincipal || null, cantidad: Number(it.cantidad),
          abastecimiento: ab[it.uid].estado, stock: ab[it.uid].stock, pedido: it.pedido || null, porCotizar: Boolean(it.porCotizar),
        });
      }
    }
    res.json({ success: true, data: filas });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/repuestos-pendientes:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/repuestos/:uid/pedido { estado: PEDIDO|RECIBIDO, nota }
// Bodega registra que pidió el repuesto al proveedor o que ya llegó.
router.post('/ordenes/:id/repuestos/:uid/pedido', autorizarPermiso(P_BODEGA), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const uid = String(req.params.uid || '');
    const estado = String(req.body?.estado || '');
    if (!['PEDIDO', 'RECIBIDO'].includes(estado)) throw new eq.ErrorEquipos('Estado de pedido no válido');
    const nota = texto(req.body?.nota, 300);
    const { orden, item } = await prisma.$transaction(async (tx) => {
      const o = await taller.cargarOrdenAbierta(tx, empresaId, id);
      const items = Array.isArray(o.items) ? o.items : [];
      const it = items.find((x) => x.uid === uid && x.tipo === 'REPUESTO');
      if (!it) throw new eq.ErrorEquipos('Repuesto no encontrado en la orden', 404);
      if (it.bodega) throw new eq.ErrorEquipos('Ese repuesto ya fue entregado por bodega');
      const pedido = { ...(it.pedido || {}), estado, [estado === 'PEDIDO' ? 'pedidoEn' : 'recibidoEn']: new Date().toISOString(), usuarioId: req.usuario.id, ...(nota ? { nota } : {}) };
      await taller.guardarItemsSiNoCambio(tx, o, items.map((x) => (x.uid === uid ? { ...x, pedido } : x)));
      await eq.registrarEvento(tx, {
        empresaId, equipoId: o.equipoId, tipo: estado === 'PEDIDO' ? 'REPUESTO_PEDIDO' : 'REPUESTO_RECIBIDO', usuarioId: req.usuario.id,
        documentoTipo: 'ORDEN_SERVICIO', documentoId: id, detalle: { numero: o.numero, repuesto: it.descripcion, cantidad: it.cantidad, nota },
      });
      return { orden: o, item: it };
    });
    if (estado === 'RECIBIDO') {
      // Llegó: avisa al técnico y a recepción (para confirmar precio al cliente si estaba por cotizar).
      await notificarSeguro(async () => {
        const recepcion = await destinatariosConPermiso(prisma, empresaId, ['servicio.recepcion'], { excluir: [req.usuario.id] });
        const usuarios = [...new Set([orden.tecnicoId, ...recepcion].filter((u) => u && u !== req.usuario.id))];
        return notificar(prisma, {
          empresaId, usuarios, tipo: 'REPUESTO_RECIBIDO', enlace: `/servicio-tecnico/${id}`, clave: `REP-${id}-${uid}-RECIBIDO`,
          titulo: `Llegó el repuesto — orden N.° ${orden.numero}`,
          mensaje: `${cant(item.cantidad)} × ${item.descripcion}${item.porCotizar ? ' · tenía el precio por confirmar: avise al cliente' : ''}`,
        });
      });
    }
    res.json({ success: true, mensaje: estado === 'PEDIDO' ? 'Repuesto marcado como pedido' : 'Repuesto marcado como recibido' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/repuestos/:uid/pedido:');
  }
});

router.get('/ordenes/:id', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId }, include: INCLUDE_ORDEN });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    const [anteriores, usuarios, empresa] = await Promise.all([
      prisma.ordenes_servicio.findMany({
        where: { empresaId, equipoId: orden.equipoId, NOT: { id } },
        select: { id: true, numero: true, tipo: true, estado: true, fallaReportada: true, diagnostico: true, createdAt: true, entregadoEn: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      prisma.usuarios.findMany({
        where: { id: { in: [orden.tecnicoId, orden.recibidoPorId].filter(Boolean) } },
        select: { id: true, nombre: true },
      }),
      prisma.empresas.findUnique({
        where: { id: empresaId },
        select: { ruc: true, razonSocial: true, nombreComercial: true, direccion: true, telefono: true, email: true },
      }),
    ]);
    const opciones = req.configuracionSistema?.equiposOpciones || {};
    const infoGarantia = await taller.infoGarantia(prisma, empresaId, orden.equipo);
    const nombre = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
    const [factura, notaVenta, listaAnticipos] = await Promise.all([
      orden.facturaId ? prisma.facturas.findFirst({ where: { id: orden.facturaId, empresaId }, select: { id: true, numeroFactura: true, importeTotal: true } }) : null,
      orden.notaVentaId ? prisma.notas_venta.findFirst({ where: { id: orden.notaVentaId, empresaId }, select: { id: true, numeroNota: true } }) : null,
      prisma.anticipos_cliente.findMany({ where: { empresaId, ordenServicioId: id }, orderBy: { id: 'asc' } }),
    ]);
    res.json({
      success: true,
      data: {
        ...publicarOrden(orden),
        tecnicoNombre: nombre[orden.tecnicoId] || null,
        recibidoPorNombre: nombre[orden.recibidoPorId] || null,
        garantiaEquipo: infoGarantia.garantia,
        ventaEquipo: infoGarantia.venta,
        compraEquipo: infoGarantia.compra,
        whatsappEmpresa: opciones.whatsappEmpresa || '',
        diasAbandono: opciones.diasAbandono || 90,
        ordenesAnteriores: anteriores,
        empresa,
        factura,
        notaVenta,
        anticipos: anticipos.resumenAnticipos(listaAnticipos),
        abastecimiento: await taller.abastecimientoRepuestos(prisma, empresaId, orden.items),
        terminosRecepcion: req.configuracionSistema?.equiposOpciones?.terminosRecepcion || '',
        consultaPublica: opciones.consultaPublicaHabilitada !== false,
        // Enlace público del estado (2026-12-21): la app móvil no conoce el
        // dominio de la web; lo arma el servidor igual que en los avisos.
        urlConsulta: opciones.consultaPublicaHabilitada !== false
          ? urlOrden(orden.codigoConsulta, { slug: req.tenant?.slug || null })
          : null,
        mesesMantenimiento: opciones.mesesMantenimientoPreventivo ?? 6,
        formatoOrdenImpresa: opciones.formatoOrdenImpresa, // ya validado por normalizarOpcionesEquipos
        transiciones: eq.TRANSICIONES_ORDEN[orden.estado] || [],
      },
    });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/ordenes/:id:');
  }
});

// GET /api/servicio-tecnico/ordenes/:id/clave — solo técnicos; queda en el historial.
router.get('/ordenes/:id/clave', autorizarPermiso(P_TECNICO), async (req, res) => {
  try {
    const id = idParam(req);
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId: req.empresa.id }, select: { id: true, numero: true, equipoId: true, claveDesbloqueo: true } });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    if (!orden.claveDesbloqueo) throw new eq.ErrorEquipos('La orden no tiene clave registrada', 404);
    let clave;
    try { clave = descifrar(orden.claveDesbloqueo); } catch { throw new eq.ErrorEquipos('No se pudo leer la clave guardada', 500); }
    await eq.registrarEvento(prisma, {
      empresaId: req.empresa.id, equipoId: orden.equipoId, tipo: 'CLAVE_CONSULTADA',
      usuarioId: req.usuario.id, documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id, detalle: { numero: orden.numero },
    });
    res.json({ success: true, data: { clave } });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/ordenes/:id/clave:');
  }
});

// POST /api/servicio-tecnico/ordenes — recepción del equipo.
// Body: { clienteId, equipoId | equipo: {…datos para registrarlo}, tipo,
//         fallaReportada, accesoriosRecibidos, estadoFisico, claveDesbloqueo,
//         prioridad, fechaPromesa, observaciones, tecnicoId }
router.post('/ordenes', autorizarPermiso(P_RECEPCION), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const body = req.body || {};
    const clienteId = parseInt(body.clienteId, 10);
    if (!clienteId) throw new eq.ErrorEquipos('Seleccione el cliente');
    const falla = texto(body.fallaReportada, 3000);
    if (!falla) throw new eq.ErrorEquipos('Describa la falla o el trabajo solicitado');
    const tipo = eq.TIPOS_ORDEN.includes(body.tipo) ? body.tipo : 'REPARACION';
    const prioridad = eq.PRIORIDADES.includes(body.prioridad) ? body.prioridad : 'NORMAL';
    const opciones = req.configuracionSistema?.equiposOpciones || {};
    const claveTexto = opciones.pedirClaveDesbloqueo === false ? '' : String(body.claveDesbloqueo || '').trim().slice(0, 100);
    // Fecha y hora en que el cliente dejó el equipo: por defecto ahora; se
    // puede corregir (equipo recibido antes de digitarlo), nunca a futuro.
    const recibidoEn = fechaOpcional(body.recibidoEn, 'Fecha de recepción') || new Date();
    if (recibidoEn.getTime() > Date.now() + 10 * 60000) throw new eq.ErrorEquipos('La fecha de recepción no puede ser futura');
    let presupuesto = null;
    if (body.presupuesto !== undefined && body.presupuesto !== null && body.presupuesto !== '') {
      presupuesto = eq.redondear(body.presupuesto);
      if (!(presupuesto >= 0)) throw new eq.ErrorEquipos('Valor estimado no válido');
    }
    // Servicio y repuestos ya cotizados al recibir (2026-12-20): muchas veces
    // el cliente deja el equipo sabiendo el costo. Si lo aceptó, la orden
    // queda con el presupuesto aprobado; los repuestos "por cotizar" se
    // confirman después.
    const itemsRecepcion = Array.isArray(body.items) && body.items.length ? taller.normalizarItemsOrden(body.items, []) : [];
    const valorAceptado = body.valorAceptado === true && itemsRecepcion.length > 0;
    let avisosRepuestos = [];
    // Anticipo cobrado al recibir el equipo (opcional, 2026-12-20).
    const anticipoBody = body.anticipo && Number(body.anticipo.monto) > 0 ? body.anticipo : null;
    if (anticipoBody && !tienePermiso(req.usuario.rol, 'servicio.recepcion', req.usuario.permisosExtra)) {
      throw new eq.ErrorEquipos('No tiene permiso para cobrar anticipos', 403);
    }

    const crear = () => prisma.$transaction(async (tx) => {
      const cliente = await tx.clientes.findFirst({ where: { id: clienteId, empresaId }, select: { id: true, razonSocial: true } });
      if (!cliente) throw new eq.ErrorEquipos('Cliente no encontrado', 404);

      let equipo;
      if (body.equipoId) {
        equipo = await tx.equipos.findFirst({ where: { id: parseInt(body.equipoId, 10), empresaId } });
        if (!equipo) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
        if (equipo.propietario === 'EMPRESA' && equipo.estado !== 'VENDIDO') {
          throw new eq.ErrorEquipos('Este equipo es parte del stock de la empresa: solo ingresa al taller después de venderlo. Las reparaciones del stock propio se registrarán como reacondicionamiento (próxima fase).');
        }
        // Un equipo de cliente puede cambiar de dueño (lo vendió o lo regaló).
        if (equipo.propietario === 'CLIENTE' && equipo.clienteId !== clienteId) {
          await tx.equipos.update({ where: { id: equipo.id }, data: { clienteId } });
          await eq.registrarEvento(tx, {
            empresaId, equipoId: equipo.id, tipo: 'CAMBIO_PROPIETARIO', usuarioId: req.usuario.id,
            detalle: { clienteAnteriorId: equipo.clienteId, clienteNuevoId: clienteId },
          });
        }
      } else if (body.equipo) {
        equipo = await eq.crearEquipo(tx, empresaId, { ...body.equipo, propietario: 'CLIENTE', clienteId, estado: 'EN_TALLER' }, req.usuario.id);
      } else {
        throw new eq.ErrorEquipos('Seleccione o registre el equipo');
      }
      const abierta = await tx.ordenes_servicio.findFirst({
        where: { empresaId, equipoId: equipo.id, estado: { notIn: eq.ESTADOS_ORDEN_CERRADOS } },
        select: { numero: true },
      });
      if (abierta) throw new eq.ErrorEquipos(`El equipo ya tiene abierta la orden N.° ${abierta.numero}`, 409);

      let items = [];
      if (itemsRecepcion.length) {
        const ab = await taller.abastecimientoRepuestos(tx, empresaId, itemsRecepcion);
        const marcado = taller.marcarPedidos(itemsRecepcion, ab, { usuarioId: req.usuario.id });
        items = marcado.items;
        avisosRepuestos = marcado.avisos;
      }
      const totalItems = items.length ? taller.totalesOrden(items).total : null;
      const hayPorCotizar = items.some((it) => it.porCotizar);

      const ultima = await tx.ordenes_servicio.findFirst({ where: { empresaId }, orderBy: { numero: 'desc' }, select: { numero: true } });
      const numero = (ultima?.numero || 0) + 1;
      const garantia = eq.estadoGarantia(equipo);

      const orden = await tx.ordenes_servicio.create({
        data: {
          empresaId,
          numero,
          clienteId,
          equipoId: equipo.id,
          tipo,
          estado: 'RECIBIDO',
          prioridad,
          fallaReportada: falla,
          accesoriosRecibidos: texto(body.accesoriosRecibidos, 1000),
          estadoFisico: texto(body.estadoFisico, 1000),
          claveDesbloqueo: claveTexto ? cifrar(claveTexto) : null,
          observaciones: texto(body.observaciones, 2000),
          fechaPromesa: fechaOpcional(body.fechaPromesa, 'Fecha prometida') || null,
          tecnicoId: parseInt(body.tecnicoId, 10) || null,
          recibidoPorId: req.usuario.id,
          recibidoEn,
          presupuesto: presupuesto ?? totalItems,
          ...(valorAceptado && !hayPorCotizar ? { aprobado: true, aprobadoPor: 'Cliente, al dejar el equipo', fechaAprobacion: new Date() } : {}),
          garantiaServicioDias: opciones.garantiaServicioDias ?? null,
          codigoConsulta: eq.generarCodigoConsulta(),
          items,
        },
      });
      await tx.equipos.update({ where: { id: equipo.id }, data: { estado: 'EN_TALLER' } });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: equipo.id, tipo: 'INGRESO_TALLER', usuarioId: req.usuario.id,
        documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id,
        detalle: { numero, tipo, falla, ...(tipo === 'GARANTIA' ? { garantia: garantia.texto } : {}) },
      });
      if (anticipoBody) {
        await registrarAnticipoOrden(tx, { empresaId, orden, cliente, equipoId: equipo.id, datos: anticipoBody, usuarioId: req.usuario.id });
      }
      return orden;
    });

    // Dos recepciones simultáneas pueden chocar en el número: se reintenta.
    let orden;
    for (let intento = 0; ; intento++) {
      try {
        avisosRepuestos = [];
        orden = await crear();
        break;
      } catch (e) {
        if (e?.code === 'P2002' && intento < 3) continue;
        throw e;
      }
    }
    await notificarSeguro(async () => {
      const tecnico = orden.tecnicoId ? await prisma.usuarios.findFirst({ where: { id: orden.tecnicoId }, select: { nombre: true } }) : null;
      await avisarRepuestos(prisma, {
        empresaId, orden, avisos: avisosRepuestos, actorId: req.usuario.id, tecnicoNombre: tecnico?.nombre,
        correo: req.configuracionSistema?.equiposOpciones?.avisosCorreoBodega !== false,
      });
      await avisarTecnicoAsignado(prisma, { empresaId, orden, tecnicoId: orden.tecnicoId, actorId: req.usuario.id });
    });
    res.status(201).json({ success: true, data: publicarOrden(orden), mensaje: `Orden N.° ${orden.numero} registrada` });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes:');
  }
});

// PUT /api/servicio-tecnico/ordenes/:id — diagnóstico, presupuesto, ítems…
router.put('/ordenes/:id', autorizarPermiso(P_EDITAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const body = req.body || {};
    const actual = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId } });
    if (!actual) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    if (eq.ESTADOS_ORDEN_CERRADOS.includes(actual.estado)) throw new eq.ErrorEquipos('La orden ya está cerrada');

    const data = {};
    const set = (k, v) => { if (v !== undefined) data[k] = v; };
    set('diagnostico', texto(body.diagnostico, 3000));
    set('accesoriosRecibidos', texto(body.accesoriosRecibidos, 1000));
    set('estadoFisico', texto(body.estadoFisico, 1000));
    set('observaciones', texto(body.observaciones, 2000));
    set('fechaPromesa', fechaOpcional(body.fechaPromesa, 'Fecha prometida'));
    if (body.fallaReportada !== undefined) {
      const f = texto(body.fallaReportada, 3000);
      if (!f) throw new eq.ErrorEquipos('La falla reportada no puede quedar vacía');
      data.fallaReportada = f;
    }
    if (body.prioridad !== undefined && eq.PRIORIDADES.includes(body.prioridad)) data.prioridad = body.prioridad;
    if (body.tecnicoId !== undefined) data.tecnicoId = parseInt(body.tecnicoId, 10) || null;
    if (body.presupuesto !== undefined) {
      data.presupuesto = body.presupuesto === '' || body.presupuesto === null ? null : eq.redondear(body.presupuesto);
      if (data.presupuesto !== null && data.presupuesto < 0) throw new eq.ErrorEquipos('Presupuesto no válido');
    }
    if (body.garantiaServicioDias !== undefined) {
      data.garantiaServicioDias = body.garantiaServicioDias === '' || body.garantiaServicioDias === null
        ? null : Math.min(730, Math.max(0, parseInt(body.garantiaServicioDias, 10) || 0));
    }
    let avisosRepuestos = [];
    if (body.items !== undefined) {
      data.items = taller.normalizarItemsOrden(body.items, actual.items);
      // Repuestos sin stock o no registrados quedan SOLICITADOS a bodega.
      const ab = await taller.abastecimientoRepuestos(prisma, empresaId, data.items);
      const marcado = taller.marcarPedidos(data.items, ab, { usuarioId: req.usuario.id });
      data.items = marcado.items;
      avisosRepuestos = marcado.avisos;
    }
    if (body.claveDesbloqueo !== undefined) {
      const c = String(body.claveDesbloqueo || '').trim().slice(0, 100);
      data.claveDesbloqueo = c ? cifrar(c) : null;
    }

    const orden = await prisma.$transaction(async (tx) => {
      // Si mientras se editaba bodega entregó/devolvió un repuesto, no se
      // pisan los ítems: el usuario actualiza la pantalla y vuelve a guardar.
      const r = await tx.ordenes_servicio.updateMany({ where: { id, empresaId, updatedAt: actual.updatedAt }, data });
      if (r.count !== 1) throw new eq.ErrorEquipos('La orden cambió mientras tanto (p. ej. bodega entregó un repuesto): actualice la pantalla y vuelva a guardar', 409);
      const o = await tx.ordenes_servicio.findFirst({ where: { id }, include: INCLUDE_ORDEN });
      if (data.diagnostico !== undefined && data.diagnostico !== actual.diagnostico && data.diagnostico) {
        await eq.registrarEvento(tx, {
          empresaId, equipoId: actual.equipoId, tipo: 'DIAGNOSTICO', usuarioId: req.usuario.id,
          documentoTipo: 'ORDEN_SERVICIO', documentoId: id, detalle: { numero: actual.numero, diagnostico: data.diagnostico },
        });
      }
      return o;
    });
    await notificarSeguro(async () => {
      const tecnico = orden.tecnicoId ? await prisma.usuarios.findFirst({ where: { id: orden.tecnicoId }, select: { nombre: true } }) : null;
      await avisarRepuestos(prisma, {
        empresaId, orden, avisos: avisosRepuestos, actorId: req.usuario.id, tecnicoNombre: tecnico?.nombre,
        correo: req.configuracionSistema?.equiposOpciones?.avisosCorreoBodega !== false,
      });
      if (data.tecnicoId && data.tecnicoId !== actual.tecnicoId) {
        await avisarTecnicoAsignado(prisma, { empresaId, orden, tecnicoId: data.tecnicoId, actorId: req.usuario.id });
      }
    });
    res.json({ success: true, data: publicarOrden(orden), mensaje: 'Orden actualizada' });
  } catch (error) {
    responderError(res, error, 'PUT /servicio-tecnico/ordenes/:id:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/estado { estado, nota }
router.post('/ordenes/:id/estado', autorizarPermiso(P_EDITAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const nuevo = req.body?.estado;
    const nota = texto(req.body?.nota, 1000);
    const orden = await prisma.$transaction(async (tx) => {
      const actual = await tx.ordenes_servicio.findFirst({ where: { id, empresaId } });
      if (!actual) throw new eq.ErrorEquipos('Orden no encontrada', 404);
      if (!eq.transicionPermitida(actual.estado, nuevo)) {
        throw new eq.ErrorEquipos(`No se puede pasar de ${actual.estado} a ${nuevo || '(vacío)'}`);
      }
      // No se "envía presupuesto" sin presupuesto (2026-12-20): el cliente
      // recibía solo un mensaje sin valores.
      if (nuevo === 'ESPERA_APROBACION' && !(taller.valorPresupuesto(actual) > 0)) {
        throw new eq.ErrorEquipos('Agregue el servicio y los repuestos con sus precios (o un valor de presupuesto) y guarde, antes de enviar el presupuesto al cliente');
      }
      const data = { estado: nuevo };
      if (nuevo === 'LISTO' || nuevo === 'NO_REPARADO') data.listoEn = new Date();
      else data.listoEn = null;
      const o = await tx.ordenes_servicio.update({ where: { id }, data, include: INCLUDE_ORDEN });
      const tipoEvento = { EN_REPARACION: 'REPARACION', LISTO: 'REPARACION_LISTA', NO_REPARADO: 'NO_REPARADO' }[nuevo] || 'CAMBIO_ESTADO_TALLER';
      await eq.registrarEvento(tx, {
        empresaId, equipoId: actual.equipoId, tipo: tipoEvento, usuarioId: req.usuario.id,
        documentoTipo: 'ORDEN_SERVICIO', documentoId: id,
        detalle: { numero: actual.numero, desde: actual.estado, hacia: nuevo, nota },
      });
      return o;
    });
    // Aviso automático al cliente (push y correo), sin esperar (2026-12-20).
    avisarClienteEnSegundoPlano(prisma, {
      orden, estado: nuevo, slug: req.tenant?.slug || null, totalOrden: taller.totalesOrden(orden.items).total,
    });
    res.json({ success: true, data: publicarOrden(orden), mensaje: 'Estado actualizado' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/estado:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/aprobacion { aprobado, aprobadoPor, presupuesto? }
router.post('/ordenes/:id/aprobacion', autorizarPermiso(P_EDITAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const aprobado = Boolean(req.body?.aprobado);
    const aprobadoPor = texto(req.body?.aprobadoPor, 150);
    if (!aprobadoPor) throw new eq.ErrorEquipos('Indique quién aprobó o rechazó (nombre y medio: llamada, WhatsApp, en persona…)');
    const orden = await prisma.$transaction(async (tx) => {
      const actual = await tx.ordenes_servicio.findFirst({ where: { id, empresaId } });
      if (!actual) throw new eq.ErrorEquipos('Orden no encontrada', 404);
      if (!['ESPERA_APROBACION', 'EN_DIAGNOSTICO', 'RECIBIDO'].includes(actual.estado)) {
        throw new eq.ErrorEquipos('La orden no está esperando aprobación');
      }
      const { orden: o } = await taller.responderPresupuesto(tx, {
        empresaId, ordenId: id, aprobado, aprobadoPor, usuarioId: req.usuario.id,
        presupuesto: req.body?.presupuesto, include: INCLUDE_ORDEN,
      });
      return o;
    });
    res.json({ success: true, data: publicarOrden(orden), mensaje: aprobado ? 'Presupuesto aprobado' : 'Presupuesto rechazado' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/aprobacion:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/entregar
// { tipo: 'factura'|'nota_venta', documentoId }  → entrega con cobro (desde el POS)
// { sinCobro: true, motivo }                      → garantía, no reparado, cortesía
router.post('/ordenes/:id/entregar', autorizarPermiso(P_ENTREGAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const body = req.body || {};
    const orden = await prisma.$transaction(async (tx) => {
      const actual = await tx.ordenes_servicio.findFirst({ where: { id, empresaId }, include: { equipo: true } });
      if (!actual) throw new eq.ErrorEquipos('Orden no encontrada', 404);
      if (actual.estado === 'ENTREGADO') throw new eq.ErrorEquipos('La orden ya fue entregada');
      if (actual.estado === 'ANULADA') throw new eq.ErrorEquipos('La orden está anulada');

      if (!['LISTO', 'NO_REPARADO'].includes(actual.estado)) {
        throw new eq.ErrorEquipos('Solo se entrega una orden en estado LISTO o NO REPARADO');
      }
      const data = { estado: 'ENTREGADO', entregadoEn: new Date(), claveDesbloqueo: null };
      const detalle = { numero: actual.numero };
      if (body.documentoId) {
        const documentoId = parseInt(body.documentoId, 10);
        if (body.tipo === 'factura') {
          const f = await tx.facturas.findFirst({ where: { id: documentoId, empresaId }, select: { id: true, numeroFactura: true } });
          if (!f) throw new eq.ErrorEquipos('Factura no encontrada', 404);
          data.facturaId = f.id;
          Object.assign(detalle, { documento: 'FACTURA', numeroDocumento: f.numeroFactura });
        } else if (body.tipo === 'nota_venta') {
          const n = await tx.notas_venta.findFirst({ where: { id: documentoId, empresaId }, select: { id: true, numeroNota: true } });
          if (!n) throw new eq.ErrorEquipos('Nota de venta no encontrada', 404);
          data.notaVentaId = n.id;
          Object.assign(detalle, { documento: 'NOTA_VENTA', numeroDocumento: n.numeroNota });
        } else {
          throw new eq.ErrorEquipos('Tipo de documento no válido');
        }
      } else {
        if (!body.sinCobro) throw new eq.ErrorEquipos('Cobre la orden en el POS o márquela como entrega sin cobro');
        const motivo = texto(body.motivo, 500);
        const total = eq.calcularTotalesItems(Array.isArray(actual.items) ? actual.items : []).total;
        if (total > 0 && actual.tipo !== 'GARANTIA' && actual.estado !== 'NO_REPARADO' && !motivo) {
          throw new eq.ErrorEquipos('La orden tiene valores por cobrar: indique el motivo de la entrega sin cobro');
        }
        detalle.sinCobro = true;
        detalle.motivo = motivo;
      }
      // Mantenimiento preventivo (fase 5): una orden de MANTENIMIENTO deja
      // agendado el siguiente. El usuario puede cambiar la fecha o no agendar.
      const datosEquipo = { estado: estadoEquipoAlSalir(actual.equipo) };
      const proximo = proximoMantenimientoAlEntregar(actual, body, req.configuracionSistema?.equiposOpciones);
      if (proximo !== undefined) {
        datosEquipo.proximoMantenimiento = proximo;
        datosEquipo.mantenimientoAvisadoEn = null;
        if (proximo) detalle.proximoMantenimiento = proximo.toISOString();
      }
      const o = await tx.ordenes_servicio.update({ where: { id }, data, include: INCLUDE_ORDEN });
      await tx.equipos.update({ where: { id: actual.equipoId }, data: datosEquipo });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: actual.equipoId, tipo: 'ENTREGA', usuarioId: req.usuario.id,
        documentoTipo: data.facturaId ? 'FACTURA' : (data.notaVentaId ? 'NOTA_VENTA' : 'ORDEN_SERVICIO'),
        documentoId: data.facturaId || data.notaVentaId || id,
        detalle: { ...detalle, garantiaServicioDias: actual.garantiaServicioDias },
      });
      return o;
    });
    res.json({ success: true, data: publicarOrden(orden), mensaje: 'Equipo entregado' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/entregar:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/anular { motivo }
router.post('/ordenes/:id/anular', autorizarPermiso(P_ENTREGAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const motivo = texto(req.body?.motivo, 500);
    if (!motivo) throw new eq.ErrorEquipos('Indique el motivo de la anulación');
    const orden = await prisma.$transaction(async (tx) => {
      const actual = await tx.ordenes_servicio.findFirst({ where: { id, empresaId }, include: { equipo: true } });
      if (!actual) throw new eq.ErrorEquipos('Orden no encontrada', 404);
      if (eq.ESTADOS_ORDEN_CERRADOS.includes(actual.estado)) throw new eq.ErrorEquipos('La orden ya está cerrada');
      const conSaldo = await tx.anticipos_cliente.findFirst({
        where: { empresaId, ordenServicioId: id, anulado: false, saldoPendiente: { gt: 0 } }, select: { numero: true },
      });
      if (conSaldo) throw new eq.ErrorEquipos(`La orden tiene el anticipo ${conSaldo.numero} sin usar: devuélvalo al cliente antes de anular la orden.`, 409);
      const o = await tx.ordenes_servicio.update({
        where: { id },
        data: { estado: 'ANULADA', motivoAnulacion: motivo, claveDesbloqueo: null, entregadoEn: new Date() },
        include: INCLUDE_ORDEN,
      });
      await tx.equipos.update({ where: { id: actual.equipoId }, data: { estado: estadoEquipoAlSalir(actual.equipo) } });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: actual.equipoId, tipo: 'ORDEN_ANULADA', usuarioId: req.usuario.id,
        documentoTipo: 'ORDEN_SERVICIO', documentoId: id, detalle: { numero: actual.numero, motivo },
      });
      return o;
    });
    res.json({ success: true, data: publicarOrden(orden), mensaje: 'Orden anulada' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/anular:');
  }
});

// ─── Anticipo del cliente (2026-12-20) ───────────────────────────────────────
// El cliente deja un abono al recibir el equipo o después. Queda como
// anticipo (ANT-CLI, asiento Caja o Bancos / Anticipos de clientes; el
// efectivo entra a la caja del día) y al cobrar la orden se aplica en la
// factura como compensación (forma de pago SRI 15).

async function registrarAnticipoOrden(tx, { empresaId, orden, cliente, equipoId, datos, usuarioId }) {
  const anticipo = await anticipos.crearAnticipoCliente(tx, {
    empresaId,
    clienteId: orden.clienteId,
    nombreCliente: cliente?.razonSocial || 'Cliente',
    monto: datos.monto,
    metodoPago: datos.metodoPago || 'efectivo',
    referencia: datos.referencia,
    observaciones: `Anticipo de la orden de servicio N.° ${orden.numero}`,
    usuarioId,
    ordenServicioId: orden.id,
    registrarEnCaja: true,
    bancoId: datos.bancoId,
  });
  await eq.registrarEvento(tx, {
    empresaId, equipoId, tipo: 'ANTICIPO', usuarioId,
    documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id,
    detalle: { numero: orden.numero, anticipo: anticipo.numero, monto: Number(anticipo.monto), metodoPago: anticipo.metodoPago },
  });
  return anticipo;
}

// POST /api/servicio-tecnico/ordenes/:id/anticipos { monto, metodoPago, referencia }
router.post('/ordenes/:id/anticipos', autorizarPermiso(P_ANTICIPO), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const anticipo = await prisma.$transaction(async (tx) => {
      const orden = await tx.ordenes_servicio.findFirst({ where: { id, empresaId }, include: { cliente: { select: { razonSocial: true } } } });
      if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
      if (eq.ESTADOS_ORDEN_CERRADOS.includes(orden.estado)) throw new eq.ErrorEquipos('La orden ya está cerrada');
      return registrarAnticipoOrden(tx, { empresaId, orden, cliente: orden.cliente, equipoId: orden.equipoId, datos: req.body || {}, usuarioId: req.usuario.id });
    });
    res.status(201).json({ success: true, data: anticipo, mensaje: `Anticipo ${anticipo.numero} registrado` });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/anticipos:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/anticipos/:aid/anular { motivo }
// Devuelve el anticipo al cliente (el efectivo sale de la caja del día).
router.post('/ordenes/:id/anticipos/:aid/anular', autorizarPermiso(P_ENTREGAR), async (req, res) => {
  try {
    const id = idParam(req);
    const aid = parseInt(req.params.aid, 10);
    if (!aid) throw new eq.ErrorEquipos('Anticipo no válido');
    const empresaId = req.empresa.id;
    const motivo = texto(req.body?.motivo, 500);
    if (!motivo) throw new eq.ErrorEquipos('Indique el motivo de la devolución');
    const anticipo = await prisma.$transaction(async (tx) => {
      const a = await tx.anticipos_cliente.findFirst({ where: { id: aid, empresaId, ordenServicioId: id } });
      if (!a) throw new eq.ErrorEquipos('Anticipo no encontrado en esta orden', 404);
      const orden = await tx.ordenes_servicio.findFirst({ where: { id, empresaId }, select: { numero: true, equipoId: true } });
      const anulado = await anticipos.anularAnticipoCliente(tx, { empresaId, anticipoId: aid, motivo, usuarioId: req.usuario.id, registrarEnCaja: true });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: orden.equipoId, tipo: 'ANTICIPO_DEVUELTO', usuarioId: req.usuario.id,
        documentoTipo: 'ORDEN_SERVICIO', documentoId: id,
        detalle: { numero: orden.numero, anticipo: a.numero, monto: Number(a.monto), motivo },
      });
      return anulado;
    });
    res.json({ success: true, mensaje: `Anticipo ${anticipo.numero} devuelto` });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/anticipos/:aid/anular:');
  }
});

// ─── Repuestos desde bodega ──────────────────────────────────────────────────
// POST /api/servicio-tecnico/ordenes/:id/bodega/entregar { uid }
router.post('/ordenes/:id/bodega/entregar', autorizarPermiso(P_BODEGA), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const uid = String(req.body?.uid || '');
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId }, select: { tecnicoId: true } });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    const tecnico = orden.tecnicoId
      ? await prisma.usuarios.findFirst({ where: { id: orden.tecnicoId }, select: { nombre: true } })
      : null;
    await prisma.$transaction((tx) => taller.entregarRepuestoBodega(tx, {
      empresaId, ordenId: id, uid, usuarioId: req.usuario.id, tecnicoNombre: tecnico?.nombre || null,
    }), { maxWait: 10000, timeout: 30000 });
    const o = await prisma.ordenes_servicio.findFirst({ where: { id }, include: INCLUDE_ORDEN });
    res.json({ success: true, data: publicarOrden(o), mensaje: `Repuesto entregado a ${tecnico?.nombre || 'el técnico'} y descontado del inventario` });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/bodega/entregar:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/bodega/devolver { uid }
router.post('/ordenes/:id/bodega/devolver', autorizarPermiso(P_BODEGA), async (req, res) => {
  try {
    const id = idParam(req);
    await prisma.$transaction((tx) => taller.devolverRepuestoBodega(tx, {
      empresaId: req.empresa.id, ordenId: id, uid: String(req.body?.uid || ''), usuarioId: req.usuario.id,
    }), { maxWait: 10000, timeout: 30000 });
    const o = await prisma.ordenes_servicio.findFirst({ where: { id }, include: INCLUDE_ORDEN });
    res.json({ success: true, data: publicarOrden(o), mensaje: 'Repuesto devuelto a bodega' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/bodega/devolver:');
  }
});

// ─── WhatsApp: queda constancia de cada aviso enviado al cliente ─────────────
// POST /api/servicio-tecnico/ordenes/:id/whatsapp { motivo, mensaje }
router.post('/ordenes/:id/whatsapp', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const mensaje = texto(req.body?.mensaje, 2000);
    if (!mensaje) throw new eq.ErrorEquipos('Escriba el mensaje');
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId }, select: { id: true, numero: true, equipoId: true } });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    await eq.registrarEvento(prisma, {
      empresaId, equipoId: orden.equipoId, tipo: 'WHATSAPP', usuarioId: req.usuario.id,
      documentoTipo: 'ORDEN_SERVICIO', documentoId: orden.id,
      detalle: { numero: orden.numero, motivo: texto(req.body?.motivo, 60), mensaje },
    });
    res.status(201).json({ success: true, mensaje: 'Aviso registrado en el historial' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/whatsapp:');
  }
});

// GET /api/servicio-tecnico/ordenes/:id/historial — eventos de esta orden
// (avisos por WhatsApp, repuestos, cambios de estado…).
router.get('/ordenes/:id/historial', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const eventos = await prisma.equipos_eventos.findMany({
      where: { empresaId, documentoTipo: 'ORDEN_SERVICIO', documentoId: id },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const usuarios = await prisma.usuarios.findMany({
      where: { id: { in: [...new Set(eventos.map((e) => e.usuarioId).filter(Boolean))] } },
      select: { id: true, nombre: true },
    });
    const nombre = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
    res.json({ success: true, data: eventos.map((e) => ({ ...e, usuarioNombre: nombre[e.usuarioId] || null })) });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/ordenes/:id/historial:');
  }
});

// ─── Fotos del equipo ────────────────────────────────────────────────────────
const SELECT_FOTO = { id: true, etapa: true, nombre: true, mime: true, tamano: true, descripcion: true, origen: true, usuarioId: true, createdAt: true };

// GET /api/servicio-tecnico/ordenes/:id/fotos — lista (sin el contenido).
router.get('/ordenes/:id/fotos', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const data = await prisma.ordenes_servicio_fotos.findMany({
      where: { ordenId: id, empresaId: req.empresa.id },
      select: SELECT_FOTO,
      orderBy: { id: 'asc' },
    });
    res.json({ success: true, data });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/ordenes/:id/fotos:');
  }
});

// GET /api/servicio-tecnico/fotos/:fid — la imagen.
router.get('/fotos/:fid', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const fid = parseInt(req.params.fid, 10);
    if (!fid) throw new eq.ErrorEquipos('Id no válido');
    const f = await prisma.ordenes_servicio_fotos.findFirst({ where: { id: fid, empresaId: req.empresa.id } });
    if (!f) throw new eq.ErrorEquipos('Foto no encontrada', 404);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(Buffer.from(f.contenido));
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/fotos/:fid:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/fotos (multipart: foto, etapa, descripcion)
router.post('/ordenes/:id/fotos', autorizarPermiso(P_VER), (req, res, next) => {
  conContextoSubida(subirFoto.single('foto'))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, mensaje: err.code === 'LIMIT_FILE_SIZE' ? 'La foto supera 6 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  try {
    const id = idParam(req);
    // req.prisma explícito: multer corta el contexto del cliente por empresa.
    const db = req.prisma || prisma;
    const foto = await taller.guardarFoto(db, {
      empresaId: req.empresa.id, ordenId: id, archivo: req.file,
      etapa: req.body?.etapa, descripcion: req.body?.descripcion, usuarioId: req.usuario.id,
      // La app móvil la marca como tomada con el celular.
      origen: req.body?.origen === 'CELULAR' ? 'CELULAR' : 'PC',
    });
    res.status(201).json({ success: true, data: foto });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/fotos:');
  }
});

// DELETE /api/servicio-tecnico/fotos/:fid
router.delete('/fotos/:fid', autorizarPermiso(P_EDITAR), async (req, res) => {
  try {
    const fid = parseInt(req.params.fid, 10);
    const f = await prisma.ordenes_servicio_fotos.findFirst({ where: { id: fid || -1, empresaId: req.empresa.id }, select: { id: true } });
    if (!f) throw new eq.ErrorEquipos('Foto no encontrada', 404);
    await prisma.ordenes_servicio_fotos.delete({ where: { id: f.id } });
    res.json({ success: true, mensaje: 'Foto eliminada' });
  } catch (error) {
    responderError(res, error, 'DELETE /servicio-tecnico/fotos/:fid:');
  }
});

/** Origen del sistema (frontend) para armar el enlace del celular. */
function origenFrontend(origenPedido) {
  try {
    const u = new URL(String(origenPedido || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch { /* usar el configurado */ }
  return (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/+$/, '');
}

// POST /api/servicio-tecnico/ordenes/:id/fotos/celular { origen } — QR para
// tomar las fotos con el celular (enlace válido 2 horas, solo sube fotos).
router.post('/ordenes/:id/fotos/celular', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId }, select: { id: true } });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    const { token, expira } = taller.crearEnlaceFotos({ db: req.prisma || prisma, empresaId, ordenId: id, usuarioId: req.usuario.id, tenantSlug: req.tenant?.slug || null });
    const url = `${origenFrontend(req.body?.origen)}/fotos-taller/${token}`;
    const qr = await QRCode.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: 'M' });
    res.json({ success: true, data: { url, qr, expira: new Date(expira).toISOString() } });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/fotos/celular:');
  }
});

// POST /api/servicio-tecnico/ordenes/:id/qr-consulta { url } — QR de la
// página pública del estado de la orden (va impreso en la orden). La URL la
// arma el frontend (origen + slug del tenant) y debe terminar en el código de
// consulta de ESTA orden.
router.post('/ordenes/:id/qr-consulta', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    if (req.configuracionSistema?.equiposOpciones?.consultaPublicaHabilitada === false) {
      throw new eq.ErrorEquipos('La consulta pública del estado de la orden está desactivada', 403);
    }
    const orden = await prisma.ordenes_servicio.findFirst({ where: { id, empresaId }, select: { codigoConsulta: true } });
    if (!orden) throw new eq.ErrorEquipos('Orden no encontrada', 404);
    let url;
    try { url = new URL(String(req.body?.url || '')); } catch { throw new eq.ErrorEquipos('Enlace no válido'); }
    if (!['https:', 'http:'].includes(url.protocol) || !url.pathname.endsWith(`/${orden.codigoConsulta}`)) {
      throw new eq.ErrorEquipos('Enlace no válido');
    }
    const qr = await QRCode.toDataURL(url.toString(), { margin: 1, width: 240, errorCorrectionLevel: 'M' });
    res.json({ success: true, data: { url: url.toString(), qr } });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/ordenes/:id/qr-consulta:');
  }
});

// ─── Mantenimiento preventivo (fase 5) ───────────────────────────────────────

// GET /api/servicio-tecnico/mantenimientos?dias=30 — equipos de clientes con
// mantenimiento vencido o dentro de los próximos N días.
router.get('/mantenimientos', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const dias = Math.min(365, Math.max(0, parseInt(req.query.dias, 10) || 30));
    const hasta = new Date(Date.now() + dias * 86400000);
    const equipos = await prisma.equipos.findMany({
      where: { empresaId, propietario: 'CLIENTE', proximoMantenimiento: { not: null, lte: hasta } },
      select: {
        id: true, identificadorPrincipal: true, identificadores: true, marca: true, modelo: true, estado: true,
        proximoMantenimiento: true, mantenimientoAvisadoEn: true,
        tipo: { select: { nombre: true, identificadores: true } },
        cliente: { select: { id: true, razonSocial: true, identificacion: true, telefono: true } },
      },
      orderBy: { proximoMantenimiento: 'asc' },
      take: 500,
    });
    const hoy = new Date();
    res.json({
      success: true,
      data: equipos.map((e) => ({
        ...e,
        vencido: new Date(e.proximoMantenimiento) < hoy,
        diasRestantes: Math.ceil((new Date(e.proximoMantenimiento) - hoy) / 86400000),
      })),
    });
  } catch (error) {
    responderError(res, error, 'GET /servicio-tecnico/mantenimientos:');
  }
});

// POST /api/servicio-tecnico/equipos/:id/mantenimiento { fecha } — agenda o
// quita (fecha vacía) el próximo mantenimiento de un equipo de cliente.
router.post('/equipos/:id/mantenimiento', autorizarPermiso(P_EDITAR), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const equipo = await prisma.equipos.findFirst({ where: { id, empresaId }, select: { id: true, propietario: true, proximoMantenimiento: true } });
    if (!equipo) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
    if (equipo.propietario !== 'CLIENTE') throw new eq.ErrorEquipos('El mantenimiento preventivo se agenda solo en equipos de clientes');
    const fecha = fechaOpcional(req.body?.fecha ?? null, 'Fecha del mantenimiento');
    await prisma.$transaction(async (tx) => {
      await tx.equipos.update({ where: { id }, data: { proximoMantenimiento: fecha, mantenimientoAvisadoEn: null } });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: id, tipo: 'MANTENIMIENTO_AGENDADO', usuarioId: req.usuario.id,
        detalle: { fecha: fecha ? fecha.toISOString() : null, anterior: equipo.proximoMantenimiento },
      });
    });
    res.json({ success: true, mensaje: fecha ? 'Mantenimiento agendado' : 'Mantenimiento quitado' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/equipos/:id/mantenimiento:');
  }
});

// POST /api/servicio-tecnico/equipos/:id/mantenimiento/aviso { mensaje } —
// registra el recordatorio enviado por WhatsApp (lo envía el usuario).
router.post('/equipos/:id/mantenimiento/aviso', autorizarPermiso(P_VER), async (req, res) => {
  try {
    const id = idParam(req);
    const empresaId = req.empresa.id;
    const mensaje = texto(req.body?.mensaje, 2000);
    if (!mensaje) throw new eq.ErrorEquipos('Escriba el mensaje');
    const equipo = await prisma.equipos.findFirst({ where: { id, empresaId, propietario: 'CLIENTE' }, select: { id: true } });
    if (!equipo) throw new eq.ErrorEquipos('Equipo no encontrado', 404);
    await prisma.$transaction(async (tx) => {
      await tx.equipos.update({ where: { id }, data: { mantenimientoAvisadoEn: new Date() } });
      await eq.registrarEvento(tx, {
        empresaId, equipoId: id, tipo: 'WHATSAPP', usuarioId: req.usuario.id,
        detalle: { motivo: 'mantenimiento', mensaje },
      });
    });
    res.status(201).json({ success: true, mensaje: 'Recordatorio registrado' });
  } catch (error) {
    responderError(res, error, 'POST /servicio-tecnico/equipos/:id/mantenimiento/aviso:');
  }
});

module.exports = router;
module.exports._interno = { publicarOrden, estadoEquipoAlSalir, proximoMantenimientoAlEntregar };
