// ====================================
// routes/notificaciones.js — AELA
// Notificaciones del usuario en la empresa activa (campana de la barra
// superior), 2026-12-20.
//   GET  /                 { noLeidas, lista } (últimas 30)
//   POST /:id/leer         marca una como leída
//   POST /leer-todas       marca todas como leídas
// ====================================
const express = require('express');
const prisma = require('../config/prisma');
const { proteger } = require('../middleware/auth');

const router = express.Router();
router.use(proteger);

const db = (req) => req.prisma || prisma;
const filtro = (req) => ({ usuarioId: req.usuario.id, empresaId: req.empresa?.id ?? req.usuario.empresaId });

router.get('/', async (req, res) => {
  try {
    const where = filtro(req);
    const [noLeidas, lista] = await Promise.all([
      db(req).notificaciones.count({ where: { ...where, leida: false } }),
      db(req).notificaciones.findMany({
        where,
        orderBy: { id: 'desc' },
        take: 30,
        select: { id: true, tipo: true, titulo: true, mensaje: true, enlace: true, leida: true, createdAt: true },
      }),
    ]);
    res.json({ success: true, data: { noLeidas, lista } });
  } catch (error) {
    // Sin la tabla (BD sin migrar) la campana simplemente queda vacía.
    if (error?.code === 'P2021') return res.json({ success: true, data: { noLeidas: 0, lista: [] } });
    console.error('GET /notificaciones:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudieron cargar las notificaciones' });
  }
});

router.post('/leer-todas', async (req, res) => {
  try {
    const r = await db(req).notificaciones.updateMany({ where: { ...filtro(req), leida: false }, data: { leida: true, leidaEn: new Date() } });
    res.json({ success: true, data: { marcadas: r.count } });
  } catch (error) {
    console.error('POST /notificaciones/leer-todas:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo actualizar' });
  }
});

router.post('/:id/leer', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!id) return res.status(400).json({ success: false, mensaje: 'Id no válido' });
    await db(req).notificaciones.updateMany({ where: { id, ...filtro(req), leida: false }, data: { leida: true, leidaEn: new Date() } });
    res.json({ success: true });
  } catch (error) {
    console.error('POST /notificaciones/:id/leer:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo actualizar' });
  }
});

module.exports = router;
