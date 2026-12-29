// ====================================
// routes/consultaOrden.js — AELA
// Página pública del estado de una orden de servicio (módulo Equipos, fase 5).
// /api/consulta-orden
// ====================================
// El cliente escanea el QR de su orden impresa (o abre el enlace que le llegó
// por WhatsApp) y ve en qué va la reparación, si ya puede retirar el equipo y
// cuánto debe pagar. SIN iniciar sesión: la credencial es el código de
// consulta (10 caracteres aleatorios, ~50 bits), único en toda la instalación.
// El tenant se resuelve por X-Tenant-Slug (resolverTenant, global en app.js),
// igual que comprobantesPublicos.js.
//
// No se exponen datos sensibles: la cédula y el IMEI/serie salen enmascarados,
// nunca la clave de desbloqueo, el teléfono ni el correo del cliente.
//   GET /:codigo             datos de la orden para mostrar e imprimir
//   POST /:codigo/respuesta  el cliente aprueba o rechaza el presupuesto
//                            (2026-12-20)
const express = require('express');
const prisma = require('../config/prisma');
const taller = require('../utils/taller');
const { normalizarOpcionesEquipos } = require('../utils/equiposOpciones');
const eq = require('../utils/equipos');
const { notificar, destinatariosConPermiso, notificarSeguro } = require('../utils/notificaciones');
const avisos = require('../utils/avisosCliente');

const router = express.Router();

// Límite por IP: el código es largo, pero se frena cualquier intento de
// adivinarlo por fuerza bruta.
const intentos = new Map();
const LIMITE = 40;
const VENTANA_MS = 10 * 60 * 1000;
function limite(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
  const t = Date.now();
  const r = intentos.get(ip);
  if (!r || t > r.hasta) {
    intentos.set(ip, { n: 1, hasta: t + VENTANA_MS });
    if (intentos.size > 5000) for (const [k, v] of intentos) if (t > v.hasta) intentos.delete(k);
    return next();
  }
  r.n += 1;
  if (r.n > LIMITE) return res.status(429).json({ success: false, mensaje: 'Demasiadas consultas seguidas. Espere unos minutos.' });
  return next();
}

const CODIGO_VALIDO = /^[A-Z0-9]{6,20}$/;

function enmascarar(valor, visibles = 4) {
  const s = String(valor || '');
  if (s.length <= visibles) return s;
  return `${'•'.repeat(Math.min(6, s.length - visibles))}${s.slice(-visibles)}`;
}

// Mensaje para el cliente según el estado (sin la jerga interna del taller).
const ESTADO_CLIENTE = {
  RECIBIDO: { titulo: 'Equipo recibido', texto: 'Su equipo está en el taller, en espera de revisión.' },
  EN_DIAGNOSTICO: { titulo: 'En revisión', texto: 'El técnico está revisando su equipo para dar el diagnóstico.' },
  ESPERA_APROBACION: { titulo: 'Esperando su aprobación', texto: 'Ya tenemos el diagnóstico y el presupuesto. Revise el presupuesto aquí abajo y apruébelo o rechácelo desde esta misma página.' },
  EN_REPARACION: { titulo: 'En reparación', texto: 'Su equipo está siendo reparado.' },
  ESPERA_REPUESTO: { titulo: 'Esperando repuesto', texto: 'Estamos esperando un repuesto para continuar con la reparación.' },
  LISTO: { titulo: '¡Listo para retirar!', texto: 'Su equipo está listo. Puede pasar a retirarlo con esta orden.' },
  NO_REPARADO: { titulo: 'Listo para retirar (sin reparar)', texto: 'No fue posible reparar su equipo. Puede pasar a retirarlo con esta orden.' },
  ENTREGADO: { titulo: 'Entregado', texto: 'El equipo ya fue entregado. ¡Gracias por su confianza!' },
  ANULADA: { titulo: 'Orden anulada', texto: 'Esta orden fue anulada. Comuníquese con nosotros si tiene dudas.' },
};

// Pasos de la línea de tiempo y el orden en que avanza una reparación.
const PASOS = [
  { clave: 'RECIBIDO', label: 'Recibido' },
  { clave: 'EN_DIAGNOSTICO', label: 'Revisión' },
  { clave: 'EN_REPARACION', label: 'Reparación' },
  { clave: 'LISTO', label: 'Listo para retirar' },
  { clave: 'ENTREGADO', label: 'Entregado' },
];
const NIVEL = {
  RECIBIDO: 0, EN_DIAGNOSTICO: 1, ESPERA_APROBACION: 1, EN_REPARACION: 2, ESPERA_REPUESTO: 2,
  LISTO: 3, NO_REPARADO: 3, ENTREGADO: 4,
};

function lineaDeTiempo(orden, eventos) {
  const nivel = NIVEL[orden.estado] ?? 0;
  // Primera vez que la orden llegó a cada paso, según el historial.
  const fechas = { RECIBIDO: orden.recibidoEn || orden.createdAt };
  for (const ev of eventos) {
    const hacia = ev.detalle?.hacia || (ev.tipo === 'ENTREGA' ? 'ENTREGADO' : null);
    const paso = hacia === 'ESPERA_APROBACION' ? 'EN_DIAGNOSTICO'
      : hacia === 'ESPERA_REPUESTO' ? 'EN_REPARACION'
        : hacia === 'NO_REPARADO' ? 'LISTO' : hacia;
    if (paso && !fechas[paso]) fechas[paso] = ev.fecha;
  }
  if (orden.listoEn && !fechas.LISTO) fechas.LISTO = orden.listoEn;
  if (orden.entregadoEn) fechas.ENTREGADO = orden.entregadoEn;
  return PASOS.map((p, i) => ({
    clave: p.clave,
    label: p.clave === 'LISTO' && orden.estado === 'NO_REPARADO' ? 'Listo (sin reparar)' : p.label,
    hecho: orden.estado !== 'ANULADA' && i <= nivel,
    actual: orden.estado !== 'ANULADA' && i === nivel,
    fecha: i <= nivel ? (fechas[p.clave] || null) : null,
  }));
}

async function avisosPublicos(db, orden, opciones) {
  if (opciones.avisosClienteAutomaticos === false || ['ENTREGADO', 'ANULADA'].includes(orden.estado)) return null;
  try {
    const claves = await avisos.clavesVapid(db);
    return { publicKey: claves.publica };
  } catch (e) {
    console.warn('consulta-orden: claves push', e?.message || e);
    return null;
  }
}

router.get('/:codigo', limite, async (req, res) => {
  try {
    const codigo = String(req.params.codigo || '').trim().toUpperCase();
    if (!CODIGO_VALIDO.test(codigo)) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });
    const db = req.prisma || prisma;
    const orden = await db.ordenes_servicio.findUnique({
      where: { codigoConsulta: codigo },
      select: {
        id: true, empresaId: true, equipoId: true, numero: true, tipo: true, estado: true, fallaReportada: true, diagnostico: true,
        accesoriosRecibidos: true, estadoFisico: true, presupuesto: true, aprobado: true, fechaAprobacion: true, items: true,
        recibidoEn: true, createdAt: true, fechaPromesa: true, listoEn: true, entregadoEn: true, garantiaServicioDias: true,
        tecnicoId: true, recibidoPorId: true,
        cliente: { select: { razonSocial: true, identificacion: true } },
        equipo: {
          select: {
            marca: true, modelo: true, identificadorPrincipal: true, identificadores: true,
            tipo: { select: { nombre: true } },
          },
        },
      },
    });
    if (!orden) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });

    // equipos_eventos guarda su fecha en `fecha` (ese modelo no tiene la de
    // creación). Un minuto de margen: el evento de recepción puede grabarse
    // antes que la orden en la misma transacción; `propios` filtra después.
    const desdeEventos = new Date(new Date(orden.createdAt).getTime() - 60000);
    const [config, empresa, cfgSri, eventos, usuarios] = await Promise.all([
      db.configuracion_sistema.findFirst({ where: { empresaId: orden.empresaId }, select: { equiposHabilitado: true, equiposOpciones: true } }),
      db.empresas.findUnique({
        where: { id: orden.empresaId },
        select: { ruc: true, razonSocial: true, nombreComercial: true, direccion: true, telefono: true, email: true },
      }),
      db.configuracion_sri.findFirst({ where: { empresaId: orden.empresaId }, select: { nombreComercial: true, logoUrl: true } }),
      db.equipos_eventos.findMany({
        where: {
          empresaId: orden.empresaId,
          equipoId: orden.equipoId,
          fecha: { gte: desdeEventos },
          tipo: { in: ['REPARACION', 'REPARACION_LISTA', 'CAMBIO_ESTADO_TALLER', 'NO_REPARADO', 'ENTREGA'] },
        },
        select: { tipo: true, detalle: true, fecha: true, documentoTipo: true, documentoId: true },
        orderBy: { fecha: 'asc' },
        take: 200,
      }),
      db.usuarios.findMany({ where: { id: { in: [orden.tecnicoId, orden.recibidoPorId].filter(Boolean) } }, select: { id: true, nombre: true } }),
    ]);
    const opciones = normalizarOpcionesEquipos(config?.equiposOpciones);
    if (!config?.equiposHabilitado || opciones.consultaPublicaHabilitada === false) {
      return res.status(404).json({ success: false, mensaje: 'La consulta en línea no está disponible para este negocio.' });
    }

    // Solo los eventos de ESTA orden (el equipo pudo tener otras antes).
    const propios = eventos.filter((ev) => (ev.documentoTipo === 'ORDEN_SERVICIO' ? ev.documentoId === orden.id : ev.detalle?.numero === orden.numero));
    const items = Array.isArray(orden.items) ? orden.items : [];
    const totales = taller.totalesOrden(items);
    const nombre = Object.fromEntries(usuarios.map((u) => [u.id, u.nombre]));
    const diagnosticoVisible = (NIVEL[orden.estado] ?? 0) >= 1 && orden.estado !== 'ANULADA';
    const puedeRetirar = ['LISTO', 'NO_REPARADO'].includes(orden.estado);
    // Presupuesto detallado (2026-12-20): mientras espera la respuesta del
    // cliente o ya aprobado, el cliente ve cada servicio y repuesto.
    const valorPresupuesto = taller.valorPresupuesto(orden);
    const verPresupuesto = valorPresupuesto > 0 && !['ANULADA', 'ENTREGADO'].includes(orden.estado)
      && (orden.estado === 'ESPERA_APROBACION' || orden.aprobado !== null);
    const presupuestoDetalle = verPresupuesto ? {
      lineas: items.filter((it) => Number(it.cantidad) > 0).map((it) => ({
        tipo: it.tipo === 'REPUESTO' ? 'Repuesto' : 'Servicio',
        descripcion: it.descripcion,
        cantidad: Number(it.cantidad),
        total: Math.round(Number(it.cantidad) * Number(it.precioUnitario) * 100) / 100,
        porCotizar: Boolean(it.porCotizar),
      })),
      subtotal: items.length ? totales.subtotal : null,
      iva: items.length ? totales.iva : null,
      total: valorPresupuesto,
      // El cliente responde desde aquí mientras la orden espera su aprobación.
      puedeResponder: orden.estado === 'ESPERA_APROBACION',
      respuesta: orden.aprobado === null || orden.aprobado === undefined ? null : { aprobado: orden.aprobado, fecha: orden.fechaAprobacion },
    } : null;
    const garantiaHasta = orden.entregadoEn && orden.garantiaServicioDias
      ? new Date(new Date(orden.entregadoEn).getTime() + orden.garantiaServicioDias * 86400000)
      : null;

    res.json({
      success: true,
      data: {
        empresa: {
          nombre: cfgSri?.nombreComercial || empresa?.nombreComercial || empresa?.razonSocial || '',
          razonSocial: empresa?.razonSocial || '',
          ruc: empresa?.ruc || '',
          direccion: empresa?.direccion || '',
          telefono: empresa?.telefono || '',
          whatsapp: opciones.whatsappEmpresa || '',
          logoUrl: cfgSri?.logoUrl || null,
        },
        orden: {
          numero: orden.numero,
          codigoConsulta: codigo,
          tipo: orden.tipo,
          estado: orden.estado,
          ...(ESTADO_CLIENTE[orden.estado] || { titulo: orden.estado, texto: '' }),
          recibidoEn: orden.recibidoEn || orden.createdAt,
          fechaPromesa: orden.fechaPromesa,
          listoEn: orden.listoEn,
          entregadoEn: orden.entregadoEn,
          fallaReportada: orden.fallaReportada,
          diagnostico: diagnosticoVisible ? (orden.diagnostico || null) : null,
          accesoriosRecibidos: orden.accesoriosRecibidos,
          estadoFisico: orden.estadoFisico,
          presupuesto: orden.presupuesto !== null ? Number(orden.presupuesto) : null,
          aprobado: orden.aprobado,
          // El valor a pagar solo cuando ya está listo (antes puede cambiar).
          total: puedeRetirar || orden.estado === 'ENTREGADO' ? totales.total : null,
          presupuestoDetalle,
          puedeRetirar,
          diasAbandono: opciones.diasAbandono,
          retirarAntesDe: puedeRetirar && orden.listoEn
            ? new Date(new Date(orden.listoEn).getTime() + opciones.diasAbandono * 86400000)
            : null,
          garantiaServicioDias: orden.garantiaServicioDias,
          garantiaHasta,
          tecnicoNombre: nombre[orden.tecnicoId] || null,
          recibidoPorNombre: nombre[orden.recibidoPorId] || null,
        },
        cliente: {
          nombre: orden.cliente?.razonSocial || '',
          identificacion: enmascarar(orden.cliente?.identificacion),
        },
        equipo: {
          tipo: orden.equipo?.tipo?.nombre || '',
          marca: orden.equipo?.marca || '',
          modelo: orden.equipo?.modelo || '',
          identificador: enmascarar(orden.equipo?.identificadorPrincipal),
          sinSerie: Boolean(orden.equipo?.identificadores?.interno && Object.keys(orden.equipo.identificadores).length === 1),
        },
        pasos: lineaDeTiempo(orden, propios),
        // Avisos automáticos en este celular (Web Push, 2026-12-20).
        avisos: await avisosPublicos(db, orden, opciones),
        terminos: String(opciones.terminosRecepcion || '').split('\n').map((l) => l.trim()).filter(Boolean),
      },
    });
  } catch (error) {
    console.error('GET /consulta-orden/:codigo:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo consultar la orden. Intente más tarde.' });
  }
});

// POST /api/consulta-orden/:codigo/respuesta { aprobado: true|false, comentario? }
// El cliente aprueba o rechaza el presupuesto desde el enlace de su orden.
// La credencial es el mismo código de consulta; límite por IP más estricto.
const intentosRespuesta = new Map();
function limiteRespuesta(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
  const t = Date.now();
  const r = intentosRespuesta.get(ip);
  if (!r || t > r.hasta) {
    intentosRespuesta.set(ip, { n: 1, hasta: t + VENTANA_MS });
    if (intentosRespuesta.size > 5000) for (const [k, v] of intentosRespuesta) if (t > v.hasta) intentosRespuesta.delete(k);
    return next();
  }
  r.n += 1;
  if (r.n > 10) return res.status(429).json({ success: false, mensaje: 'Demasiados intentos seguidos. Espere unos minutos.' });
  return next();
}

router.post('/:codigo/respuesta', limiteRespuesta, async (req, res) => {
  try {
    const codigo = String(req.params.codigo || '').trim().toUpperCase();
    if (!CODIGO_VALIDO.test(codigo)) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });
    if (typeof req.body?.aprobado !== 'boolean') return res.status(400).json({ success: false, mensaje: 'Indique si aprueba o rechaza el presupuesto.' });
    const aprobado = req.body.aprobado;
    const comentario = String(req.body?.comentario || '').trim().slice(0, 500) || null;
    const db = req.prisma || prisma;
    const base = await db.ordenes_servicio.findUnique({
      where: { codigoConsulta: codigo },
      select: { id: true, empresaId: true, numero: true, estado: true, tecnicoId: true, items: true, presupuesto: true, cliente: { select: { razonSocial: true } } },
    });
    if (!base) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });
    if (!await require('../utils/accesoSuscripcion').comprobarEmpresaPublica(req, res, db, base.empresaId)) return;
    const config = await db.configuracion_sistema.findFirst({ where: { empresaId: base.empresaId }, select: { equiposHabilitado: true, equiposOpciones: true } });
    const opciones = normalizarOpcionesEquipos(config?.equiposOpciones);
    if (!config?.equiposHabilitado || opciones.consultaPublicaHabilitada === false) {
      return res.status(404).json({ success: false, mensaje: 'La consulta en línea no está disponible para este negocio.' });
    }
    if (base.estado !== 'ESPERA_APROBACION') return res.status(409).json({ success: false, mensaje: 'Este presupuesto ya fue respondido o la orden cambió. Actualice la página.' });
    if (!(taller.valorPresupuesto(base) > 0)) return res.status(409).json({ success: false, mensaje: 'Aún no hay un presupuesto para aprobar.' });

    const nombre = base.cliente?.razonSocial || 'El cliente';
    const aprobadoPor = `${nombre} (desde el enlace de la orden)`.slice(0, 150);
    await db.$transaction((tx) => taller.responderPresupuesto(tx, {
      empresaId: base.empresaId, ordenId: base.id, aprobado, aprobadoPor, origen: 'ENLACE', comentario,
      estadosPermitidos: ['ESPERA_APROBACION'],
    }));

    // Aviso al técnico y a recepción.
    await notificarSeguro(async () => {
      const recepcion = await destinatariosConPermiso(db, base.empresaId, ['servicio.recepcion']);
      return notificar(db, {
        empresaId: base.empresaId,
        usuarios: [base.tecnicoId, ...recepcion].filter(Boolean),
        tipo: aprobado ? 'PRESUPUESTO_APROBADO' : 'PRESUPUESTO_RECHAZADO',
        enlace: `/servicio-tecnico/${base.id}`,
        clave: `PRES-${base.id}-${Date.now()}`,
        titulo: `${aprobado ? '✅ Presupuesto aprobado' : '❌ Presupuesto rechazado'} — orden N.° ${base.numero}`,
        mensaje: `${nombre} respondió desde el enlace de la orden${comentario ? `: «${comentario}»` : ''}${aprobado ? '. Puede continuar con la reparación.' : '. El equipo queda listo para retirar sin reparar.'}`,
      });
    });
    res.json({
      success: true,
      mensaje: aprobado ? '¡Gracias! Aprobó el presupuesto: continuaremos con la reparación.' : 'Registramos que no desea la reparación. Puede retirar su equipo.',
    });
  } catch (error) {
    if (error instanceof eq.ErrorEquipos) return res.status(error.status).json({ success: false, mensaje: error.message });
    console.error('POST /consulta-orden/:codigo/respuesta:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo registrar su respuesta. Intente más tarde.' });
  }
});

// POST /api/consulta-orden/:codigo/avisos { subscription, url }   activa los avisos en este celular
// DELETE /api/consulta-orden/:codigo/avisos { endpoint }          los desactiva
async function ordenParaAvisos(req) {
  const codigo = String(req.params.codigo || '').trim().toUpperCase();
  if (!CODIGO_VALIDO.test(codigo)) return null;
  const db = req.prisma || prisma;
  const orden = await db.ordenes_servicio.findUnique({ where: { codigoConsulta: codigo }, select: { id: true, empresaId: true, estado: true } });
  return orden ? { db, orden } : null;
}

router.post('/:codigo/avisos', limiteRespuesta, async (req, res) => {
  try {
    const r = await ordenParaAvisos(req);
    if (!r) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });
    if (!await require('../utils/accesoSuscripcion').comprobarEmpresaPublica(req, res, r.db, r.orden.empresaId)) return;
    if (['ENTREGADO', 'ANULADA'].includes(r.orden.estado)) return res.status(409).json({ success: false, mensaje: 'Esta orden ya está cerrada.' });
    const s = await avisos.suscribir(r.db, {
      empresaId: r.orden.empresaId, ordenId: r.orden.id, suscripcion: req.body?.subscription,
      url: typeof req.body?.url === 'string' && req.body.url.startsWith('/estado-orden') ? req.body.url : null,
      userAgent: req.headers['user-agent'],
    });
    if (!s) return res.status(400).json({ success: false, mensaje: 'No se pudo activar los avisos en este celular.' });
    res.json({ success: true, mensaje: 'Listo: le avisaremos en este celular cuando su orden cambie.' });
  } catch (error) {
    console.error('POST /consulta-orden/:codigo/avisos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo activar los avisos. Intente más tarde.' });
  }
});

router.delete('/:codigo/avisos', limiteRespuesta, async (req, res) => {
  try {
    const r = await ordenParaAvisos(req);
    if (!r) return res.status(404).json({ success: false, mensaje: 'No encontramos una orden con ese código.' });
    if (!await require('../utils/accesoSuscripcion').comprobarEmpresaPublica(req, res, r.db, r.orden.empresaId)) return;
    await avisos.desuscribir(r.db, { ordenId: r.orden.id, endpoint: req.body?.endpoint });
    res.json({ success: true, mensaje: 'Avisos desactivados en este celular.' });
  } catch (error) {
    console.error('DELETE /consulta-orden/:codigo/avisos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo desactivar los avisos.' });
  }
});

module.exports = router;
module.exports._interno = { enmascarar, lineaDeTiempo, ESTADO_CLIENTE };
