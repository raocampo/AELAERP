// ====================================
// routes/contactoPublico.js — Formulario "Solicita tu demo" de la página web
// POST /api/contacto — SIN autenticación ni tenant.
// ====================================
// Envía la solicitud por correo al equipo de ventas (CONTACTO_DESTINO, por
// defecto ventas@corpsimtelec.com) con "Responder a" = correo del visitante.
// Protecciones:
//   - Al visitante NO se le envía ningún correo: así el formulario no sirve
//     para mandar correos a direcciones ajenas.
//   - Campo trampa "sitio_web" (oculto en la página): si viene lleno es un
//     robot; se responde OK sin enviar nada.
//   - Límite por IP (5 cada 10 min) y tope general por hora.
//   - Longitudes máximas, sin saltos de línea en los campos cortos y HTML
//     escapado en el cuerpo del correo.
// No se guarda nada en la base de datos.
const express = require('express');
const email = require('../utils/email');

const router = express.Router();

const VENTANA_IP_MS = 10 * 60 * 1000;
const MAX_POR_IP = 5;
const VENTANA_GLOBAL_MS = 60 * 60 * 1000;
const MAX_GLOBAL = 100;

const porIp = new Map(); // ip -> { n, hasta }
let global = { n: 0, hasta: 0 };

function limiteContacto(req, res, next) {
  const ahora = Date.now();
  const ip = req.ip || req.socket?.remoteAddress || 'desconocida';
  const c = porIp.get(ip);
  if (!c || ahora > c.hasta) {
    porIp.set(ip, { n: 1, hasta: ahora + VENTANA_IP_MS });
    if (porIp.size > 5000) for (const [k, v] of porIp) if (ahora > v.hasta) porIp.delete(k);
  } else if (++c.n > MAX_POR_IP) {
    return res.status(429).json({ ok: false, error: 'Ya recibimos varias solicitudes desde tu conexión. Intenta de nuevo en unos minutos o escríbenos por WhatsApp.' });
  }
  if (ahora > global.hasta) global = { n: 0, hasta: ahora + VENTANA_GLOBAL_MS };
  if (++global.n > MAX_GLOBAL) {
    return res.status(429).json({ ok: false, error: 'En este momento no podemos recibir más solicitudes. Escríbenos por WhatsApp.' });
  }
  return next();
}

const LIMITES = { nombre: 120, empresa: 160, email: 160, telefono: 40, plan: 80, mensaje: 2000 };
const EMAIL_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/;

// Texto corto: una sola línea, sin caracteres de control.
const linea = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
// Texto largo: conserva saltos de línea, quita otros caracteres de control.
const parrafo = (v, max) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const escapar = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function validarSolicitud(body = {}) {
  const datos = {
    nombre: linea(body.nombre, LIMITES.nombre),
    empresa: linea(body.empresa, LIMITES.empresa),
    email: linea(body.email, LIMITES.email).toLowerCase(),
    telefono: linea(body.telefono, LIMITES.telefono),
    plan: linea(body.plan, LIMITES.plan),
    mensaje: parrafo(body.mensaje, LIMITES.mensaje),
  };
  if (datos.nombre.length < 2) return { error: 'Escribe tu nombre.' };
  if (!EMAIL_RE.test(datos.email)) return { error: 'Escribe un correo electrónico válido.' };
  if (datos.telefono && !/^[0-9+()\-\s.]{6,40}$/.test(datos.telefono)) return { error: 'El teléfono solo puede tener números, espacios y los signos + ( ) -.' };
  return { datos };
}

function armarCorreo(d) {
  const filas = [
    ['Nombre', d.nombre],
    ['Empresa / RUC', d.empresa],
    ['Correo', d.email],
    ['WhatsApp / Teléfono', d.telefono],
    ['Plan de interés', d.plan],
  ].filter(([, v]) => v);
  const texto = [
    'Nueva solicitud de demo desde la página web de AELA ERP.',
    '',
    ...filas.map(([k, v]) => `${k}: ${v}`),
    ...(d.mensaje ? ['', 'Mensaje:', d.mensaje] : []),
    '',
    'Responde este correo para contestarle directamente al interesado.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b">
<h2 style="color:#7c3aed;margin:0 0 12px">Nueva solicitud de demo</h2>
<table cellpadding="6" style="border-collapse:collapse">${filas.map(([k, v]) => `<tr><td style="color:#64748b">${escapar(k)}</td><td><strong>${escapar(v)}</strong></td></tr>`).join('')}</table>
${d.mensaje ? `<p style="margin:16px 0 4px;color:#64748b">Mensaje:</p><p style="white-space:pre-wrap;margin:0">${escapar(d.mensaje)}</p>` : ''}
<p style="margin-top:20px;font-size:12px;color:#94a3b8">Enviado desde el formulario de la página web. Responde este correo para contestarle directamente.</p>
</div>`;
  return {
    asunto: `Solicitud de demo: ${d.nombre}${d.empresa ? ` (${d.empresa})` : ''}`.slice(0, 200),
    texto,
    html,
  };
}

router.post('/', limiteContacto, async (req, res) => {
  // Campo trampa: las personas no lo ven; los robots suelen llenarlo.
  if (linea(req.body?.sitio_web, 200)) {
    return res.json({ ok: true, mensaje: 'Recibimos tu solicitud. Te contactaremos pronto.' });
  }
  const { error, datos } = validarSolicitud(req.body);
  if (error) return res.status(400).json({ ok: false, error });

  const correo = armarCorreo(datos);
  try {
    await email.enviarConFallback({
      from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
      to: process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com',
      replyTo: datos.email,
      subject: `[AELA ERP] ${correo.asunto}`,
      text: correo.texto,
      html: correo.html,
    });
  } catch (err) {
    console.error('[contacto] No se pudo enviar la solicitud:', err.message);
    return res.status(502).json({ ok: false, error: 'No pudimos enviar tu solicitud en este momento. Escríbenos por WhatsApp.' });
  }
  return res.json({ ok: true, mensaje: 'Recibimos tu solicitud. Te contactaremos pronto.' });
});

// Para las pruebas.
router._interno = { validarSolicitud, armarCorreo, reiniciarLimites: () => { porIp.clear(); global = { n: 0, hasta: 0 }; } };

module.exports = router;
