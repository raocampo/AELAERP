// ====================================
// routes/contactoPublico.js — Formulario "Solicita tu demo" de la página web
// POST /api/contacto — SIN autenticación ni tenant.
// ====================================
// Envía la solicitud por correo al equipo de ventas (CONTACTO_DESTINO, por
// defecto ventas@corpsimtelec.com) con "Responder a" = correo del visitante.
// Además:
//   - El correo a ventas trae una "Respuesta sugerida" ya personalizada y un
//     enlace "Responder con esta plantilla" que abre el correo listo.
//   - Al visitante se le envía un acuse de recibo con TEXTO FIJO: solo usa su
//     primer nombre (letras) y el plan si es uno de la lista. No repite el
//     mensaje ni la empresa, así el formulario no sirve para mandar contenido
//     ajeno a otras direcciones. Máximo un acuse por correo cada 24 h.
//     Se desactiva con CONTACTO_ACUSE=0.
// Protecciones:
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

const VENTANA_ACUSE_MS = 24 * 60 * 60 * 1000;

const porIp = new Map(); // ip -> { n, hasta }
const acusesEnviados = new Map(); // correo -> hasta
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

const WHATSAPP = '+593 97 889 3520';
const WHATSAPP_URL = 'https://wa.me/593978893520';
const WEB = 'https://aelaerp.corpsimtelec.com';
const REGISTRO = `${WEB}/registro.html`;
const HERRAMIENTAS = `${WEB}/herramientas.html`;

// Planes de la página web (valores del formulario) y qué resaltar en la demo.
const PLANES = {
  'Lite (gratis)': 'emitir tus facturas electrónicas y usar el punto de venta básico sin costo',
  'Esencial ($35/mes)': 'facturar, preparar tus declaraciones y el ATS',
  'Negocio ($55/mes)': 'facturar, vender desde el punto de venta y llevar tu inventario',
  'Completo ($85/mes)': 'facturar, llevar la contabilidad completa y la nómina',
  'Contador Directo ($35/año)': 'atender a los clientes de tu despacho contable desde una sola cuenta',
  'No sé todavía, quiero asesoría': 'elegir el plan que mejor se ajusta a tu negocio',
};
// Plan para mencionar por nombre (solo si es uno de la lista y no es "No sé").
const planConocido = (plan) => (PLANES[plan] && !plan.startsWith('No sé') ? plan : '');

// Primer nombre: solo letras (con tildes), apóstrofo o guion; máx. 30.
function primerNombre(nombre) {
  const p = String(nombre || '').trim().split(' ')[0].replace(/[^\p{L}'-]/gu, '').slice(0, 30);
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

// Respuesta sugerida para que ventas conteste (texto + correo prellenado).
function armarRespuestaSugerida(d) {
  const nombre = primerNombre(d.nombre);
  const plan = planConocido(d.plan);
  const enfoque = PLANES[d.plan] || 'facturar electrónicamente y organizar tu negocio';
  const asunto = 'Tu demostración de AELA ERP';
  const texto = [
    `Hola${nombre ? ` ${nombre}` : ''},`,
    '',
    `Gracias por tu interés en AELA ERP${plan ? ` y en el Plan ${plan}` : ''}.`,
    '',
    `Te propongo una demostración de 30 minutos por videollamada para mostrarte cómo ${enfoque}, con ejemplos de tu propio negocio.`,
    '',
    '¿Qué día y hora te quedan mejor esta semana? También podemos coordinar por WhatsApp.',
    '',
    `Mientras tanto, puedes crear tu cuenta gratis y probar la facturación electrónica: ${REGISTRO}`,
    '',
    'Saludos,',
    'Equipo AELA ERP',
    `WhatsApp: ${WHATSAPP}`,
    WEB,
  ].join('\n');
  const mailto = `mailto:${encodeURIComponent(d.email)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`;
  return { asunto, texto, mailto };
}

// Acuse de recibo al visitante: texto fijo (solo primer nombre y plan de la lista).
function armarAcuse(d) {
  const nombre = primerNombre(d.nombre);
  const plan = planConocido(d.plan);
  const saludo = `Hola${nombre ? ` ${nombre}` : ''},`;
  const recibido = `Recibimos tu solicitud de demostración de AELA ERP${plan ? ` para el Plan ${plan}` : ''}.`;
  const texto = [
    saludo,
    '',
    recibido,
    'Un asesor te contactará en máximo 1 día hábil, por WhatsApp o por este correo, para coordinar la demostración.',
    '',
    `Si prefieres adelantar, escríbenos por WhatsApp: ${WHATSAPP} (${WHATSAPP_URL}).`,
    `Mientras tanto, puedes usar gratis nuestras herramientas del SRI: ${HERRAMIENTAS}`,
    '',
    'Saludos,',
    'Equipo AELA ERP',
    '',
    'Si no hiciste esta solicitud, ignora este correo.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e293b;max-width:560px;line-height:1.5">
<h2 style="color:#7c3aed;margin:0 0 16px">AELA ERP</h2>
<p>${escapar(saludo)}</p>
<p>${escapar(recibido)}<br>Un asesor te contactará en <strong>máximo 1 día hábil</strong>, por WhatsApp o por este correo, para coordinar la demostración.</p>
<p style="margin:24px 0"><a href="${WHATSAPP_URL}" style="background:#16a34a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Escribir por WhatsApp</a></p>
<p>Mientras tanto, puedes usar gratis nuestras <a href="${HERRAMIENTAS}" style="color:#7c3aed">herramientas del SRI</a> (consulta de RUC, clave de acceso y más).</p>
<p>Saludos,<br><strong>Equipo AELA ERP</strong><br>WhatsApp: ${WHATSAPP}</p>
<p style="margin-top:28px;font-size:12px;color:#94a3b8">Si no hiciste esta solicitud, ignora este correo.</p>
</div>`;
  return { asunto: 'Recibimos tu solicitud de demostración — AELA ERP', texto, html };
}

// ¿Se puede enviar el acuse a este correo? (uno cada 24 h)
function puedeAcusar(correo) {
  if (process.env.CONTACTO_ACUSE === '0') return false;
  const ahora = Date.now();
  const hasta = acusesEnviados.get(correo);
  if (hasta && ahora < hasta) return false;
  acusesEnviados.set(correo, ahora + VENTANA_ACUSE_MS);
  if (acusesEnviados.size > 5000) for (const [k, v] of acusesEnviados) if (ahora > v) acusesEnviados.delete(k);
  return true;
}

function armarCorreo(d) {
  const sugerida = armarRespuestaSugerida(d);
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
    '',
    '--- Respuesta sugerida (cópiala y ajústala) ---',
    '',
    sugerida.texto,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b">
<h2 style="color:#7c3aed;margin:0 0 12px">Nueva solicitud de demo</h2>
<table cellpadding="6" style="border-collapse:collapse">${filas.map(([k, v]) => `<tr><td style="color:#64748b">${escapar(k)}</td><td><strong>${escapar(v)}</strong></td></tr>`).join('')}</table>
${d.mensaje ? `<p style="margin:16px 0 4px;color:#64748b">Mensaje:</p><p style="white-space:pre-wrap;margin:0">${escapar(d.mensaje)}</p>` : ''}
<div style="margin-top:24px;padding:16px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc">
<p style="margin:0 0 10px;font-weight:bold;color:#334155">Respuesta sugerida</p>
<p style="white-space:pre-wrap;margin:0 0 16px">${escapar(sugerida.texto)}</p>
<a href="${escapar(sugerida.mailto)}" style="background:#7c3aed;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-weight:bold">Responder con esta plantilla</a>
</div>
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
  // Acuse al visitante. Si falla, la solicitud ya llegó a ventas: solo se registra.
  if (puedeAcusar(datos.email)) {
    const acuse = armarAcuse(datos);
    try {
      await email.enviarConFallback({
        from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
        to: datos.email,
        replyTo: process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com',
        subject: acuse.asunto,
        text: acuse.texto,
        html: acuse.html,
      });
    } catch (err) {
      console.error('[contacto] No se pudo enviar el acuse de recibo:', err.message);
    }
  }
  return res.json({ ok: true, mensaje: 'Recibimos tu solicitud. Te contactaremos pronto.' });
});

// Para las pruebas.
router._interno = { validarSolicitud, armarCorreo, armarAcuse, armarRespuestaSugerida, primerNombre, reiniciarLimites: () => { porIp.clear(); acusesEnviados.clear(); global = { n: 0, hasta: 0 }; } };

module.exports = router;
