// ====================================
// RUTAS: AUDITORÍA (2026-12-21)
// Consulta de la tabla auditoria de la empresa activa: quién hizo qué y
// cuándo. Solo lectura; permiso auditoria.ver (administrador y contador).
//   GET /api/auditoria          → lista paginada con filtros
//   GET /api/auditoria/filtros  → usuarios, módulos y acciones registrados
//   GET /api/auditoria/exportar → CSV (máx. 5000 filas) con los mismos filtros
// ====================================
const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { esLiteConTopes } = require('../utils/cupoAnual');

const router = express.Router();
router.use(proteger, autorizarPermiso('auditoria.ver'));
router.use((req, res, next) => (esLiteConTopes(req.empresa)
  ? res.status(403).json({ success: false, mensaje: 'La auditoría no está incluida en el plan Lite' })
  : next()));

const MAX_EXPORTAR = 5000;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

/** Filtros de la consulta → where de Prisma (siempre de la empresa activa). */
function construirWhere(empresaId, q = {}) {
  const where = { empresaId };
  const fecha = {};
  // Las fechas llegan como día local de Ecuador (UTC-5).
  if (FECHA.test(q.desde || '')) fecha.gte = new Date(`${q.desde}T00:00:00-05:00`);
  if (FECHA.test(q.hasta || '')) fecha.lte = new Date(`${q.hasta}T23:59:59.999-05:00`);
  if (fecha.gte || fecha.lte) where.fecha = fecha;
  const usuarioId = parseInt(q.usuarioId, 10);
  if (usuarioId > 0) where.usuarioId = usuarioId;
  if (q.modulo) where.tabla = String(q.modulo).slice(0, 100);
  if (q.accion) where.accion = String(q.accion).slice(0, 100);
  const registroId = parseInt(q.registroId, 10);
  if (registroId > 0) where.registroId = registroId;
  return where;
}

const incluirUsuario = { usuario: { select: { id: true, nombre: true, username: true } } };

router.get('/', async (req, res) => {
  try {
    const where = construirWhere(req.empresa.id, req.query);
    const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 50, 1), 100);
    const pagina = Math.max(parseInt(req.query.pagina, 10) || 1, 1);
    const [registros, total] = await Promise.all([
      prisma.auditoria.findMany({
        where, include: incluirUsuario, orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
        skip: (pagina - 1) * limite, take: limite,
      }),
      prisma.auditoria.count({ where }),
    ]);
    res.json({ success: true, data: registros, total, pagina, limite });
  } catch (error) {
    console.error('GET /auditoria:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar la auditoría' });
  }
});

router.get('/filtros', async (req, res) => {
  try {
    const empresaId = req.empresa.id;
    const [modulos, acciones, conUsuario] = await Promise.all([
      prisma.auditoria.findMany({ where: { empresaId, tabla: { not: null } }, distinct: ['tabla'], select: { tabla: true } }),
      prisma.auditoria.findMany({ where: { empresaId }, distinct: ['accion'], select: { accion: true } }),
      prisma.auditoria.findMany({ where: { empresaId, usuarioId: { not: null } }, distinct: ['usuarioId'], select: { usuarioId: true } }),
    ]);
    const ids = conUsuario.map((r) => r.usuarioId).filter(Boolean);
    const usuarios = ids.length
      ? await prisma.usuarios.findMany({ where: { id: { in: ids } }, select: { id: true, nombre: true, username: true }, orderBy: { nombre: 'asc' } })
      : [];
    res.json({
      success: true,
      data: {
        modulos: modulos.map((m) => m.tabla).filter(Boolean).sort(),
        acciones: acciones.map((a) => a.accion).filter(Boolean).sort(),
        usuarios,
      },
    });
  } catch (error) {
    console.error('GET /auditoria/filtros:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudieron cargar los filtros' });
  }
});

const celda = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Texto corto del detalle para el CSV. */
function detalleTexto(r) {
  const n = r.datosNuevos || {};
  if (n.cambios && r.datosAntes) {
    const v = (x) => (typeof x === 'string' ? x : JSON.stringify(x ?? ''));
    return Object.keys(n.cambios).map((k) => `${k}: ${v(r.datosAntes[k])} → ${v(n.cambios[k])}`).join(' | ');
  }
  const partes = [];
  if (n.ruta) partes.push(n.ruta);
  if (n.descripcion) partes.push(n.descripcion);
  const resto = { ...n };
  delete resto.ruta; delete resto.descripcion;
  if (Object.keys(resto).length) partes.push(JSON.stringify(resto.cuerpo ?? resto));
  return partes.join(' · ').slice(0, 2000);
}

router.get('/exportar', async (req, res) => {
  try {
    const where = construirWhere(req.empresa.id, req.query);
    const registros = await prisma.auditoria.findMany({
      where, include: incluirUsuario, orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: MAX_EXPORTAR,
    });
    const filas = [['Fecha', 'Usuario', 'Acción', 'Módulo', 'Registro', 'IP', 'Detalle']];
    for (const r of registros) {
      filas.push([
        new Date(r.fecha).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }),
        r.usuario ? `${r.usuario.nombre} (${r.usuario.username})` : '',
        r.accion, r.tabla || '', r.registroId || '', r.ip || '', detalleTexto(r),
      ]);
    }
    const csv = '\uFEFF' + filas.map((f) => f.map(celda).join(';')).join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="auditoria-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(csv);
  } catch (error) {
    console.error('GET /auditoria/exportar:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo exportar la auditoría' });
  }
});

router._interno = { construirWhere, detalleTexto };
module.exports = router;
