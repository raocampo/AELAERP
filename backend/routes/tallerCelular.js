const conContextoSubida = require('../utils/subidaConContexto');
// ====================================
// routes/tallerCelular.js — Fotos del equipo desde el celular
// /api/taller-celular
// ====================================
// El computador pide un QR en la orden de servicio (POST
// /api/servicio-tecnico/ordenes/:id/fotos/celular). El celular abre el enlace
// (sin iniciar sesión: el token es la credencial, vale 2 horas y solo permite
// SUBIR fotos a esa orden) y toma las fotos con su cámara.
//   GET  /t/:token         datos mínimos de la orden para mostrar en el celular
//   POST /t/:token/fotos   sube una foto (multipart: foto, etapa, descripcion)
const express = require('express');
const multer = require('multer');
const taller = require('../utils/taller');
const { ErrorEquipos } = require('../utils/equipos');

const router = express.Router();
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: taller.MAX_FOTO_BYTES } });

// Límite simple por IP (el enlace es público).
const contadores = new Map();
function limite(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
  const t = Date.now();
  const c = contadores.get(ip);
  if (!c || t > c.hasta) {
    contadores.set(ip, { n: 1, hasta: t + 60 * 1000 });
    if (contadores.size > 5000) for (const [k, v] of contadores) if (t > v.hasta) contadores.delete(k);
    return next();
  }
  c.n += 1;
  if (c.n > 120) return res.status(429).json({ success: false, mensaje: 'Demasiadas solicitudes seguidas. Espere un momento.' });
  return next();
}

function enlaceOError(req, res) {
  const e = taller.obtenerEnlaceFotos(req.params.token);
  if (!e) {
    res.status(404).json({ success: false, mensaje: 'El enlace caducó. Pida un QR nuevo en la orden de servicio.' });
    return null;
  }
  return e;
}

router.get('/t/:token', limite, async (req, res) => {
  const e = enlaceOError(req, res);
  if (!e) return;
  if (!await require('../utils/accesoSuscripcion').comprobarEnlacePublico(req, res, e)) return;
  try {
    const orden = await e.db.ordenes_servicio.findFirst({
      where: { id: e.ordenId, empresaId: e.empresaId },
      select: {
        numero: true,
        equipo: { select: { marca: true, modelo: true, identificadorPrincipal: true } },
        cliente: { select: { razonSocial: true } },
        _count: { select: { fotos: true } },
      },
    });
    if (!orden) return res.status(404).json({ success: false, mensaje: 'La orden ya no existe' });
    res.json({
      success: true,
      data: {
        numero: orden.numero,
        equipo: [orden.equipo?.marca, orden.equipo?.modelo].filter(Boolean).join(' ') || 'Equipo',
        identificador: orden.equipo?.identificadorPrincipal || '',
        // Solo el primer nombre: la página es pública.
        cliente: String(orden.cliente?.razonSocial || '').split(' ')[0] || '',
        fotos: orden._count?.fotos ?? 0,
        maxFotos: taller.MAX_FOTOS_ORDEN,
        expira: new Date(e.expira).toISOString(),
      },
    });
  } catch (err) {
    console.error('[taller-celular] GET:', err.message);
    res.status(500).json({ success: false, mensaje: 'No se pudo leer la orden' });
  }
});

router.post('/t/:token/fotos', limite, async (req, res, next) => {
  const enlace = enlaceOError(req, res);
  if (!enlace || !await require('../utils/accesoSuscripcion').comprobarEnlacePublico(req, res, enlace)) return;
  conContextoSubida(subir.single('foto'))(req, res, (err) => {
    if (err) return res.status(400).json({ success: false, mensaje: err.code === 'LIMIT_FILE_SIZE' ? 'La foto supera 6 MB' : err.message });
    return next();
  });
}, async (req, res) => {
  const e = enlaceOError(req, res);
  if (!e) return;
  if (!await require('../utils/accesoSuscripcion').comprobarEnlacePublico(req, res, e)) return;
  try {
    const foto = await taller.guardarFoto(e.db, {
      empresaId: e.empresaId,
      ordenId: e.ordenId,
      archivo: req.file,
      etapa: req.body?.etapa,
      descripcion: req.body?.descripcion,
      usuarioId: e.usuarioId,
      origen: 'CELULAR',
    });
    res.status(201).json({ success: true, data: { id: foto.id } });
  } catch (err) {
    if (err instanceof ErrorEquipos) return res.status(err.status).json({ success: false, mensaje: err.message });
    console.error('[taller-celular] POST foto:', err.message);
    res.status(500).json({ success: false, mensaje: 'No se pudo guardar la foto' });
  }
});

module.exports = router;
