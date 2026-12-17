// ====================================
// routes/agenteImpresion.js — Agente de impresión (impresoras de la red local)
// ====================================
// Para el administrador (sesión normal):
//   GET    /api/agente-impresion/estado  → ¿hay clave? ¿está conectado?
//   POST   /api/agente-impresion/clave   → genera una clave nueva (se muestra UNA vez)
//   DELETE /api/agente-impresion/clave   → revoca la clave (el agente deja de funcionar)
//   POST   /api/agente-impresion/prueba  → imprime un ticket de prueba por el agente
//
// Para el agente (cabecera Authorization: Bearer <clave>, y X-Tenant-Slug si
// la clave tiene tenant):
//   GET    /api/agente-impresion/trabajos               → long-poll de tickets
//   POST   /api/agente-impresion/trabajos/:id/resultado → { ok, error }
// Ver utils/agenteImpresion.js.
const express = require('express');
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const agente = require('../utils/agenteImpresion');
const { generarTicketPrueba } = require('../utils/impresoraEscPos');

const router = express.Router();

// ── Agente ─────────────────────────────────────────────────────────────
// Límite simple por IP para los intentos con clave inválida.
const fallos = new Map(); // ip -> { n, hasta }
function bloqueado(ip) {
  const f = fallos.get(ip);
  return Boolean(f && Date.now() < f.hasta && f.n >= 20);
}
function anotarFallo(ip) {
  const ahora = Date.now();
  const f = fallos.get(ip);
  if (!f || ahora > f.hasta) fallos.set(ip, { n: 1, hasta: ahora + 15 * 60 * 1000 });
  else f.n += 1;
  if (fallos.size > 5000) for (const [k, v] of fallos) if (ahora > v.hasta) fallos.delete(k);
}

async function autenticarAgente(req, res, next) {
  const ip = req.ip || 'desconocida';
  if (bloqueado(ip)) return res.status(429).json({ ok: false, error: 'Demasiados intentos con una clave inválida. Espere unos minutos.' });
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const datos = agente.leerClave(token);
  // La clave dice a qué tenant pertenece: debe coincidir con el resuelto por X-Tenant-Slug.
  if (!datos || (datos.tenantSlug || null) !== (req.tenant?.slug || null)) {
    anotarFallo(ip);
    return res.status(401).json({ ok: false, error: 'Clave del agente no válida.' });
  }
  try {
    const cfg = await prisma.configuracion_sistema.findUnique({
      where: { empresaId: datos.empresaId },
      select: { agenteImpresionTokenHash: true },
    });
    if (!agente.claveValida(token, cfg?.agenteImpresionTokenHash)) {
      anotarFallo(ip);
      return res.status(401).json({ ok: false, error: 'Clave del agente no válida o revocada. Genere una nueva en Configuración → Impresión.' });
    }
    req.claveAgente = agente.claveDe(datos.empresaId, datos.tenantSlug);
    return next();
  } catch (err) {
    console.error('[agente-impresion] autenticar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo validar la clave.' });
  }
}

router.get('/trabajos', autenticarAgente, async (req, res) => {
  const esperaMs = Math.max(0, Math.min(Number(req.query.espera) || 25000, 25000));
  const trabajos = await agente.tomarTrabajos(req.claveAgente, {
    esperaMs,
    version: req.headers['x-agente-version'],
    equipo: req.headers['x-agente-equipo'],
  });
  res.json({ ok: true, data: trabajos });
});

router.post('/trabajos/:id/resultado', autenticarAgente, (req, res) => {
  const ok = agente.reportar(req.claveAgente, String(req.params.id), {
    ok: req.body?.ok === true,
    error: req.body?.error,
  });
  res.json({ ok: true, data: { registrado: ok } });
});

// ── Administrador ──────────────────────────────────────────────────────
const soloConfig = [proteger, autorizarPermiso('sistema.configurar')];

router.get('/estado', proteger, async (req, res) => {
  try {
    const cfg = await prisma.configuracion_sistema.findUnique({
      where: { empresaId: req.empresa.id },
      select: { agenteImpresionTokenHash: true, agenteImpresionCreadoEn: true },
    });
    res.json({
      ok: true,
      data: {
        configurado: Boolean(cfg?.agenteImpresionTokenHash),
        creadoEn: cfg?.agenteImpresionCreadoEn || null,
        ...agente.estadoAgente(agente.claveDeRequest(req)),
      },
    });
  } catch (err) {
    console.error('[agente-impresion] estado:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudo leer el estado del agente.' });
  }
});

router.post('/clave', soloConfig, async (req, res) => {
  try {
    const { token, hash } = agente.generarClave(req.empresa.id, req.tenant?.slug);
    await prisma.configuracion_sistema.update({
      where: { empresaId: req.empresa.id },
      data: { agenteImpresionTokenHash: hash, agenteImpresionCreadoEn: new Date() },
    });
    res.json({
      ok: true,
      data: {
        clave: token, // solo se muestra esta vez
        servidor: `${req.protocol}://${req.get('host')}/api`,
        tenant: req.tenant?.slug || null,
      },
    });
  } catch (err) {
    console.error('[agente-impresion] generar clave:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudo generar la clave.' });
  }
});

router.delete('/clave', soloConfig, async (req, res) => {
  try {
    await prisma.configuracion_sistema.update({
      where: { empresaId: req.empresa.id },
      data: { agenteImpresionTokenHash: null, agenteImpresionCreadoEn: null },
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[agente-impresion] revocar clave:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudo revocar la clave.' });
  }
});

router.post('/prueba', proteger, async (req, res) => {
  const clave = agente.claveDeRequest(req);
  if (!agente.conectado(clave)) {
    return res.status(409).json({ ok: false, error: 'El Agente de impresión no está conectado. Revise que el programa esté abierto en el computador del local.' });
  }
  try {
    const cfg = await prisma.configuracion_sistema.findUnique({
      where: { empresaId: req.empresa.id },
      select: { impresoraIp: true, impresoraPuerto: true, impresoraAncho: true },
    });
    const ip = String(req.body?.ip || cfg?.impresoraIp || '').trim();
    const puerto = parseInt(req.body?.puerto || cfg?.impresoraPuerto || 9100, 10);
    if (!ip) return res.status(400).json({ ok: false, error: 'Indique la IP de la impresora.' });
    await agente.encolar(clave, { ip, puerto, datos: generarTicketPrueba(cfg?.impresoraAncho || 80), descripcion: 'prueba' });
    res.json({ ok: true, mensaje: `Ticket de prueba enviado a ${ip}:${puerto} por el agente.` });
  } catch (err) {
    res.status(502).json({ ok: false, error: err.message });
  }
});

router._interno = { reiniciarFallos: () => fallos.clear() };

module.exports = router;
