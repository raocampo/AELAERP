// ====================================
// routes/lectorRemoto.js — Celular como lector de código de barras
// /api/lector-remoto
// ====================================
// Computador (con sesión iniciada):
//   POST   /sesiones                  crea la sesión y devuelve el QR para el celular
//   GET    /sesiones/:id/codigos      espera códigos nuevos (?desde=N, consulta larga)
//   DELETE /sesiones/:id              desvincula el celular
// Celular (sin iniciar sesión; el token del enlace es la credencial):
//   GET    /t/:token                  comprueba el enlace y avisa "conectado"
//   POST   /t/:token/codigos          envía un código leído { codigo }
// Ver utils/lectorRemoto.js.
const express = require('express');
const QRCode = require('qrcode');
const { proteger } = require('../middleware/auth');
const prisma = require('../config/prisma');
const lector = require('../utils/lectorRemoto');

const router = express.Router();

const ESPERA_MAX_MS = 25 * 1000;

function duenoDe(req) {
  return `${req.tenant?.slug ?? ''}:${req.usuario.id}`;
}

/** Origen del sistema (frontend) para armar el enlace del celular. */
function origenFrontend(origenPedido) {
  try {
    const u = new URL(String(origenPedido || ''));
    if (u.protocol === 'https:' || u.protocol === 'http:') return u.origin;
  } catch { /* usar el configurado */ }
  return (process.env.FRONTEND_URL || 'http://localhost:5173').split(',')[0].trim().replace(/\/+$/, '');
}

// ─── Límite simple por IP para el celular ──────────────────────────────
const contadores = new Map(); // ip -> { n, hasta }
function limiteCelular(req, res, next) {
  const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
  const t = Date.now();
  const c = contadores.get(ip);
  if (!c || t > c.hasta) {
    contadores.set(ip, { n: 1, hasta: t + 60 * 1000 });
    if (contadores.size > 5000) for (const [k, v] of contadores) if (t > v.hasta) contadores.delete(k);
    return next();
  }
  c.n += 1;
  if (c.n > 240) return res.status(429).json({ ok: false, error: 'Demasiadas lecturas seguidas. Espere un momento.' });
  return next();
}

// ─── Computador ───────────────────────────────────────────────────────
router.post('/sesiones', proteger, async (req, res) => {
  try {
    const sesion = lector.crearSesion(duenoDe(req), {
      etiqueta: req.usuario.nombre, tenantSlug: req.tenant?.slug || null,
      empresaId: req.empresa?.id ?? req.usuario.empresaId ?? null,
      db: req.prisma || prisma,
    });
    const url = `${origenFrontend(req.body?.origen)}/lector/${sesion.token}`;
    const qr = await QRCode.toDataURL(url, { margin: 1, width: 280, errorCorrectionLevel: 'M' });
    res.json({
      ok: true,
      data: { id: sesion.id, url, qr, expira: new Date(sesion.expira).toISOString(), ultimo: sesion.secuencia },
    });
  } catch (err) {
    console.error('[lector-remoto] crear sesión:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudo preparar el lector con celular.' });
  }
});

router.get('/sesiones/:id/codigos', proteger, async (req, res) => {
  const sesion = lector.obtenerPorId(req.params.id, duenoDe(req));
  if (!sesion) return res.status(404).json({ ok: false, error: 'La vinculación del celular terminó. Vuelva a vincularlo.' });
  const espera = Math.min(Math.max(Number(req.query.espera) || 0, 0), ESPERA_MAX_MS);
  lector.senalComputador(sesion);
  const { promesa, cancelar } = lector.esperarCambios(sesion, req.query.desde, espera);
  // Si el computador corta la conexión antes de responder, dejar de esperar.
  res.on('close', () => { if (!res.writableFinished) cancelar(); });
  const datos = await promesa;
  lector.senalComputador(sesion);
  if (res.headersSent || res.writableEnded) return undefined;
  if (!datos.activa) return res.status(404).json({ ok: false, error: 'La vinculación del celular terminó. Vuelva a vincularlo.' });
  return res.json({ ok: true, data: datos });
});

router.delete('/sesiones/:id', proteger, (req, res) => {
  lector.cerrarSesion(req.params.id, duenoDe(req));
  res.json({ ok: true });
});

// ─── Celular ──────────────────────────────────────────────────────────
router.get('/t/:token', limiteCelular, async (req, res) => {
  const sesion = lector.obtenerPorToken(req.params.token);
  if (!sesion) return res.status(404).json({ ok: false, error: 'El enlace caducó o fue cerrado. Escanee de nuevo el QR que muestra el computador.' });
  if (!await require('../utils/accesoSuscripcion').comprobarEnlacePublico(req, res, sesion)) return;
  lector.senalCelular(sesion);
  return res.json({
    ok: true,
    data: {
      usuario: sesion.etiqueta,
      expira: new Date(sesion.expira).toISOString(),
      computadorConectado: lector.computadorConectado(sesion),
    },
  });
});

/** Producto del catálogo con ese código (principal o auxiliar), para confirmarlo en el celular. */
async function buscarProducto(sesion, codigo) {
  if (!sesion.db || !sesion.empresaId) return undefined;
  try {
    const p = await sesion.db.productos_servicios.findFirst({
      where: {
        empresaId: sesion.empresaId,
        activo: true,
        OR: [
          { codigoPrincipal: { equals: codigo, mode: 'insensitive' } },
          { codigoAuxiliar: { equals: codigo, mode: 'insensitive' } },
        ],
      },
      select: { nombre: true, precioUnitario: true },
    });
    return p ? { nombre: p.nombre, precio: Number(p.precioUnitario) } : null;
  } catch (err) {
    console.error('[lector-remoto] buscar producto:', err.message);
    return undefined; // no se pudo consultar: el celular no muestra nada
  }
}

router.post('/t/:token/codigos', limiteCelular, async (req, res) => {
  const sesion = lector.obtenerPorToken(req.params.token);
  if (!sesion) return res.status(404).json({ ok: false, error: 'El enlace caducó o fue cerrado. Escanee de nuevo el QR que muestra el computador.' });
  if (!await require('../utils/accesoSuscripcion').comprobarEnlacePublico(req, res, sesion)) return;
  const registro = lector.agregarCodigo(sesion, req.body?.codigo);
  if (!registro) return res.status(400).json({ ok: false, error: 'Código no válido (vacío o demasiado largo).' });
  const producto = await buscarProducto(sesion, registro.codigo);
  return res.json({
    ok: true,
    data: {
      n: registro.n,
      codigo: registro.codigo,
      producto, // { nombre, precio } | null (no está en el catálogo) | undefined (no se pudo consultar)
      computadorConectado: lector.computadorConectado(sesion),
    },
  });
});

module.exports = router;
