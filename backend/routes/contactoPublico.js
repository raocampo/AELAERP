const { responderErrorPublico } = require('../utils/respuestasSeguras');
// ====================================
// routes/contactoPublico.js — Formulario "Solicita tu demo" de la página web
// POST /api/contacto — SIN autenticación ni tenant.
// ====================================
// Envía la solicitud por correo al equipo de ventas (CONTACTO_DESTINO, por
// defecto ventas@corpsimtelec.com) con "Responder a" = correo del visitante.
// Además:
//   - El correo a ventas trae una "Respuesta sugerida" ya personalizada y el
//     botón "Revisar y enviar respuesta" (página de AELA, ver más abajo).
//     Si falla el acuse al visitante, ventas recibe un aviso.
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
    return res.status(429).json({ ok: false, error: 'Ya recibimos varias solicitudes desde su conexión. Intente de nuevo en unos minutos o escríbanos por WhatsApp.' });
  }
  if (ahora > global.hasta) global = { n: 0, hasta: ahora + VENTANA_GLOBAL_MS };
  if (++global.n > MAX_GLOBAL) {
    return res.status(429).json({ ok: false, error: 'En este momento no podemos recibir más solicitudes. Escríbanos por WhatsApp.' });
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
  if (datos.nombre.length < 2) return { error: 'Escriba su nombre.' };
  if (!EMAIL_RE.test(datos.email)) return { error: 'Escriba un correo electrónico válido.' };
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
  'Lite (gratis)': 'emitir sus facturas electrónicas y usar el punto de venta básico sin costo',
  'Esencial ($35/mes)': 'facturar, preparar sus declaraciones y el ATS',
  'Negocio ($55/mes)': 'facturar, vender desde el punto de venta y llevar su inventario',
  'Completo ($85/mes)': 'facturar, llevar la contabilidad completa y la nómina',
  'Contador Directo ($35/año)': 'atender a los clientes de su despacho contable desde una sola cuenta',
  'No sé todavía, quiero asesoría': 'elegir el plan que mejor se ajusta a lo que necesita',
  'Firma electrónica': 'obtener su firma electrónica y dejarla lista para facturar',
};
// Firma electrónica (2026-12-21): la vendemos para completar el sistema. Su
// solicitud no es una demo: asunto, acuse y respuesta sugerida propios.
const FIRMA = 'Firma electrónica';
const esFirma = (d) => d?.plan === FIRMA;
// Buzón que recibe la solicitud (y la copia de la respuesta): las de firma
// electrónica van a su propio buzón de ventas (CONTACTO_FIRMA).
const buzonVentas = (d) => (esFirma(d)
  ? process.env.CONTACTO_FIRMA || 'ventas.firmaelectronica@corpsimtelec.com'
  : process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com');
// Plan para mencionar por nombre (solo si es uno de la lista y no es "No sé").
const planConocido = (plan) => (PLANES[plan] && !plan.startsWith('No sé') ? plan : '');

// Primer nombre: solo letras (con tildes), apóstrofo o guion; máx. 30.
function primerNombre(nombre) {
  const p = String(nombre || '').trim().split(' ')[0].replace(/[^\p{L}'-]/gu, '').slice(0, 30);
  return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : '';
}

// Respuesta sugerida para que ventas conteste (texto + correo prellenado).
function armarRespuestaSugerida(d) {
  if (esFirma(d)) return armarRespuestaFirma(d);
  const nombre = primerNombre(d.nombre);
  const plan = planConocido(d.plan);
  const enfoque = PLANES[d.plan] || 'facturar electrónicamente y organizar su negocio';
  const asunto = 'Su demostración de AELA ERP';
  const texto = [
    `Hola${nombre ? ` ${nombre}` : ''},`,
    '',
    `Gracias por su interés en AELA ERP${plan ? ` y en el Plan ${plan}` : ''}.`,
    '',
    `Le propongo una demostración de 30 minutos por videollamada para mostrarle cómo ${enfoque}, con ejemplos de su propio negocio.`,
    '',
    '¿Qué día y hora le quedan mejor esta semana? También podemos coordinar por WhatsApp.',
    '',
    `Mientras tanto, puede crear su cuenta gratis y probar la facturación electrónica: ${REGISTRO}`,
    '',
    'Saludos,',
    'Equipo AELA ERP',
    `WhatsApp: ${WHATSAPP}`,
    WEB,
  ].join('\n');
  const mailto = `mailto:${encodeURIComponent(d.email)}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto)}`;
  return { asunto, texto, mailto };
}

// Respuesta sugerida para una solicitud de firma electrónica (sin precios:
// ventas los agrega al contestar).
function armarRespuestaFirma(d) {
  const nombre = primerNombre(d.nombre);
  const asunto = 'Su firma electrónica — AELA ERP';
  const texto = [
    `Hola${nombre ? ` ${nombre}` : ''},`,
    '',
    'Gracias por solicitar su firma electrónica con AELA ERP.',
    '',
    'El trámite es 100 % en línea, con validación de identidad, y la emisión se hace todos los días, incluidos fines de semana y feriados. Los certificados los emiten entidades de certificación acreditadas por ARCOTEL.',
    '',
    'Para enviarle los requisitos y el valor, por favor indíquenos:',
    '1. Si la firma es para persona natural o para una empresa (representante legal).',
    '2. La vigencia que necesita (desde 7 días hasta 5 años).',
    '',
    `Con la firma lista, puede crear su cuenta gratis en AELA ERP y emitir su primera factura electrónica: ${REGISTRO}`,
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
  const firma = esFirma(d);
  const saludo = `Hola${nombre ? ` ${nombre}` : ''},`;
  const recibido = firma
    ? 'Recibimos su solicitud de firma electrónica.'
    : `Recibimos su solicitud de demostración de AELA ERP${plan ? ` para el Plan ${plan}` : ''}.`;
  const siguiente = firma
    ? 'Un asesor le contactará en máximo 1 día hábil, por WhatsApp o por este correo, con los requisitos y el valor.'
    : 'Un asesor le contactará en máximo 1 día hábil, por WhatsApp o por este correo, para coordinar la demostración.';
  const texto = [
    saludo,
    '',
    recibido,
    siguiente,
    '',
    `Si prefiere adelantar, escríbanos por WhatsApp: ${WHATSAPP} (${WHATSAPP_URL}).`,
    `Mientras tanto, puede usar gratis nuestras herramientas del SRI: ${HERRAMIENTAS}`,
    '',
    'Saludos,',
    'Equipo AELA ERP',
    '',
    'Si no hizo esta solicitud, ignore este correo.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e293b;max-width:560px;line-height:1.5">
<h2 style="color:#7c3aed;margin:0 0 16px">AELA ERP</h2>
<p>${escapar(saludo)}</p>
<p>${escapar(recibido)}<br>${escapar(siguiente).replace('máximo 1 día hábil', '<strong>máximo 1 día hábil</strong>')}</p>
<p style="margin:24px 0"><a href="${WHATSAPP_URL}" style="background:#16a34a;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Escribir por WhatsApp</a></p>
<p>Mientras tanto, puede usar gratis nuestras <a href="${HERRAMIENTAS}" style="color:#7c3aed">herramientas del SRI</a> (consulta de RUC, clave de acceso y más).</p>
<p>Saludos,<br><strong>Equipo AELA ERP</strong><br>WhatsApp: ${WHATSAPP}</p>
<p style="margin-top:28px;font-size:12px;color:#94a3b8">Si no hizo esta solicitud, ignore este correo.</p>
</div>`;
  return { asunto: firma ? 'Recibimos su solicitud de firma electrónica — AELA ERP' : 'Recibimos su solicitud de demostración — AELA ERP', texto, html };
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

function armarCorreo(d, { acuse = false } = {}) {
  const sugerida = armarRespuestaSugerida(d);
  const token = firmarRespuesta(d);
  const enlace = token ? enlaceRespuesta(token) : '';
  const filas = [
    ['Nombre', d.nombre],
    ['Empresa / RUC', d.empresa],
    ['Correo', d.email],
    ['WhatsApp / Teléfono', d.telefono],
    ['Plan de interés', d.plan],
  ].filter(([, v]) => v);
  const texto = [
    `${esFirma(d) ? 'Nueva solicitud de firma electrónica' : 'Nueva solicitud de demo'} desde la página web de AELA ERP.`,
    '',
    ...filas.map(([k, v]) => `${k}: ${v}`),
    ...(d.mensaje ? ['', 'Mensaje:', d.mensaje] : []),
    '',
    ...(acuse ? ['Al interesado ya se le envió un acuse de recibo automático (si no lo encuentra, puede estar en Spam).', ''] : []),
    ...(enlace ? [`Revisar y enviar la respuesta sugerida: ${enlace}`, ''] : []),
    'O responda este correo para contestarle directamente al interesado.',
    '',
    '--- Respuesta sugerida (cópiela y ajústela) ---',
    '',
    sugerida.texto,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1e293b">
<h2 style="color:#7c3aed;margin:0 0 12px">${esFirma(d) ? 'Nueva solicitud de firma electrónica' : 'Nueva solicitud de demo'}</h2>
<table cellpadding="6" style="border-collapse:collapse">${filas.map(([k, v]) => `<tr><td style="color:#64748b">${escapar(k)}</td><td><strong>${escapar(v)}</strong></td></tr>`).join('')}</table>
${d.mensaje ? `<p style="margin:16px 0 4px;color:#64748b">Mensaje:</p><p style="white-space:pre-wrap;margin:0">${escapar(d.mensaje)}</p>` : ''}
<div style="margin-top:24px;padding:16px;border:1px solid #e2e8f0;border-radius:8px;background:#f8fafc">
<p style="margin:0 0 10px;font-weight:bold;color:#334155">Respuesta sugerida</p>
<p style="white-space:pre-wrap;margin:0 0 16px">${escapar(sugerida.texto)}</p>
${enlace ? `<a href="${escapar(enlace)}" style="background:#7c3aed;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold">Revisar y enviar respuesta</a>
<p style="margin:12px 0 0;font-size:12px;color:#64748b">Abre una página de AELA para ajustar el texto y enviarlo (sale desde AELA ERP con copia a ventas). El enlace dura 7 días y sirve una vez. Si usa un programa de correo instalado, también puede <a href="${escapar(sugerida.mailto)}" style="color:#7c3aed">abrir la plantilla en su programa</a>.</p>` : `<a href="${escapar(sugerida.mailto)}" style="background:#7c3aed;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none;font-weight:bold">Responder con esta plantilla</a>`}
</div>
${acuse ? '<p style="margin-top:16px;font-size:13px;color:#15803d">✓ Al interesado ya se le envió un acuse de recibo automático (si no lo encuentra, puede estar en Spam).</p>' : ''}
<p style="margin-top:20px;font-size:12px;color:#94a3b8">Enviado desde el formulario de la página web. Responda este correo para contestarle directamente.</p>
</div>`;
  return {
    asunto: `${esFirma(d) ? 'Solicitud de firma electrónica' : 'Solicitud de demo'}: ${d.nombre}${d.empresa ? ` (${d.empresa})` : ''}`.slice(0, 200),
    texto,
    html,
  };
}

router.post('/', limiteContacto, async (req, res) => {
  // Campo trampa: las personas no lo ven; los robots suelen llenarlo.
  if (linea(req.body?.sitio_web, 200)) {
    return res.json({ ok: true, mensaje: 'Recibimos su solicitud. Le contactaremos pronto.' });
  }
  const { error, datos } = validarSolicitud(req.body);
  if (error) return res.status(400).json({ ok: false, error });

  const acusar = puedeAcusar(datos.email);
  const correo = armarCorreo(datos, { acuse: acusar });
  try {
    await email.enviarConFallback({
      from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
      to: buzonVentas(datos),
      replyTo: datos.email,
      subject: `[AELA ERP] ${correo.asunto}`,
      text: correo.texto,
      html: correo.html,
    });
  } catch (err) {
    console.error('[contacto] No se pudo enviar la solicitud:', err.message);
    if (acusar) acusesEnviados.delete(datos.email); // que pueda reintentar
    res.locals.mensajeErrorPublico = 'No se pudo enviar la solicitud. Intente nuevamente o escríbanos por WhatsApp.';
    return responderErrorPublico(res, 502, { ok: false, error: 'No pudimos enviar su solicitud en este momento. Escríbanos por WhatsApp.' });
  }
  // Acuse al visitante. Si falla, la solicitud ya llegó a ventas: solo se registra.
  if (acusar) {
    const acuse = armarAcuse(datos);
    try {
      await email.enviarConFallback({
        from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
        to: datos.email,
        replyTo: buzonVentas(datos),
        subject: acuse.asunto,
        text: acuse.texto,
        html: acuse.html,
      });
    } catch (err) {
      console.error('[contacto] No se pudo enviar el acuse de recibo:', err.message);
      // Antes el fallo solo quedaba en el registro del servidor: ahora ventas se entera.
      try {
        await email.enviarConFallback({
          from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
          to: buzonVentas(datos),
          subject: `[AELA ERP] No se pudo enviar el acuse a ${datos.email}`.slice(0, 200),
          text: [
            `El acuse de recibo automático a ${datos.email} (${datos.nombre}) no se pudo enviar.`,
            `Motivo: ${err.message}`,
            '',
            'Conteste desde el correo de la solicitud con «Revisar y enviar respuesta» o con «Responder».',
          ].join('\n'),
        });
      } catch (err2) {
        console.error('[contacto] Tampoco se pudo avisar a ventas:', err2.message);
      }
    }
  }
  return res.json({ ok: true, mensaje: 'Recibimos su solicitud. Le contactaremos pronto.' });
});

// ── Responder desde el correo de ventas (2026-12-21) ─────────────────────
// El botón «Responder con esta plantilla» era un enlace mailto:, que los
// correos web (Zoho, Gmail) bloquean: la respuesta nunca salía. Ahora el
// correo a ventas trae un enlace FIRMADO a una página de AELA donde se revisa
// y edita el texto y se envía desde el servidor, con copia oculta a ventas.
//   - El enlace lleva nombre, correo y plan firmados con HMAC: no se puede
//     cambiar el destinatario.
//   - Vence a los 7 días y se usa una sola vez (en memoria: un reinicio del
//     servidor permitiría reenviarla, nada más).
//   - El GET solo muestra la página; el envío es un POST con el botón, así
//     los antivirus que abren los enlaces del correo no envían nada.
const crypto = require('crypto');

const API_PUBLICA = String(process.env.API_PUBLIC_URL || 'https://aelaerp-production.up.railway.app/api').replace(/\/+$/, '');
const VIGENCIA_RESPUESTA_MS = 7 * 24 * 60 * 60 * 1000;
const respuestasEnviadas = new Map(); // firma -> fecha de envío

const secretoRespuesta = () => process.env.CONTACTO_SECRETO || process.env.JWT_SECRET || '';
const hmac = (s, texto) => crypto.createHmac('sha256', s).update(texto).digest('base64url');

function firmarRespuesta(d, ahora = Date.now()) {
  const s = secretoRespuesta();
  if (!s) return null;
  const cuerpo = Buffer.from(JSON.stringify({ n: d.nombre, e: d.email, p: d.plan || '', x: ahora + VIGENCIA_RESPUESTA_MS })).toString('base64url');
  return `${cuerpo}.${hmac(s, cuerpo)}`;
}

function verificarRespuesta(token, ahora = Date.now()) {
  const s = secretoRespuesta();
  const [cuerpo, firma] = String(token || '').split('.');
  if (!s || !cuerpo || !firma) return { error: 'El enlace no es válido.' };
  const esperada = Buffer.from(hmac(s, cuerpo));
  const recibida = Buffer.from(firma);
  if (esperada.length !== recibida.length || !crypto.timingSafeEqual(esperada, recibida)) return { error: 'El enlace no es válido.' };
  let datos;
  try { datos = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')); } catch { return { error: 'El enlace no es válido.' }; }
  if (!datos?.e || !EMAIL_RE.test(datos.e)) return { error: 'El enlace no es válido.' };
  if (ahora > Number(datos.x)) return { error: 'El enlace venció (dura 7 días). Responda desde su correo con el botón «Responder».' };
  return { datos: { nombre: datos.n || '', email: datos.e, plan: datos.p || '' }, firma };
}

const enlaceRespuesta = (token) => `${API_PUBLICA}/contacto/responder?t=${encodeURIComponent(token)}`;

// Texto a HTML: escapa y convierte las direcciones web en enlaces.
const textoAHtml = (t) => escapar(t).replace(/https?:\/\/[^\s<]+/g, (u) => `<a href="${u}" style="color:#7c3aed">${u}</a>`);

function pagina(titulo, cuerpo) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${escapar(titulo)} — AELA ERP</title>
<style>
body{margin:0;background:#f1f5f9;font-family:system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1e293b}
main{max-width:720px;margin:32px auto;padding:0 16px}
.tarjeta{background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:24px 28px;box-shadow:0 12px 30px rgba(15,23,42,.06)}
.marca{font-weight:800;color:#7c3aed;letter-spacing:.02em;margin-bottom:6px}
h1{font-size:1.35rem;margin:0 0 6px}
p{line-height:1.55}
.nota{color:#64748b;font-size:.9rem}
label{display:block;font-weight:600;font-size:.9rem;margin:16px 0 6px}
input,textarea{width:100%;box-sizing:border-box;border:1px solid #cbd5e1;border-radius:10px;padding:10px 12px;font:inherit;font-size:.95rem}
textarea{min-height:320px;resize:vertical;line-height:1.5}
.para{display:inline-block;background:#f5f3ff;border:1px solid #ddd6fe;color:#5b21b6;border-radius:999px;padding:4px 12px;font-size:.9rem}
button{margin-top:18px;background:#7c3aed;color:#fff;border:0;border-radius:10px;padding:12px 22px;font-size:1rem;font-weight:700;cursor:pointer}
button:hover{background:#6d28d9}
.ok{color:#15803d}.error{color:#b91c1c}
</style></head><body><main><div class="tarjeta"><div class="marca">AELA ERP · Ventas</div>${cuerpo}</div></main></body></html>`;
}

router.get('/responder', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { error, datos, firma } = verificarRespuesta(req.query.t);
  if (error) return res.status(400).send(pagina('Enlace no válido', `<h1 class="error">No se puede usar este enlace</h1><p>${escapar(error)}</p>`));
  const enviada = respuestasEnviadas.get(firma);
  if (enviada) {
    return res.send(pagina('Respuesta ya enviada', `<h1 class="ok">✓ Esta respuesta ya se envió</h1><p>Se envió a <strong>${escapar(datos.email)}</strong> el ${escapar(new Date(enviada).toLocaleString('es-EC', { timeZone: 'America/Guayaquil' }))}. Para escribirle de nuevo, use «Responder» en su correo.</p>`));
  }
  const sugerida = armarRespuestaSugerida(datos);
  return res.send(pagina('Responder solicitud', `<h1>Responder a ${escapar(datos.nombre)}</h1>
<p class="nota">Revise y ajuste el texto; al enviar, el correo sale desde AELA ERP y usted recibe una copia oculta en ventas. Las respuestas del interesado le llegan a ventas.</p>
<p>Para: <span class="para">${escapar(datos.email)}</span></p>
<form method="post" action="responder">
<input type="hidden" name="t" value="${escapar(req.query.t)}">
<label for="asunto">Asunto</label><input id="asunto" name="asunto" maxlength="200" required value="${escapar(sugerida.asunto)}">
<label for="texto">Mensaje</label><textarea id="texto" name="texto" maxlength="5000" required>${escapar(sugerida.texto)}</textarea>
<button type="submit">✉️ Enviar respuesta</button>
</form>`));
});

router.post('/responder', limiteContacto, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const { error, datos, firma } = verificarRespuesta(req.body?.t);
  if (error) return res.status(400).send(pagina('Enlace no válido', `<h1 class="error">No se puede usar este enlace</h1><p>${escapar(error)}</p>`));
  if (respuestasEnviadas.has(firma)) {
    return res.send(pagina('Respuesta ya enviada', `<h1 class="ok">✓ Esta respuesta ya se envió</h1><p>No se volvió a enviar. Para escribirle de nuevo, use «Responder» en su correo.</p>`));
  }
  const asunto = linea(req.body?.asunto, 200) || 'Su demostración de AELA ERP';
  const texto = parrafo(req.body?.texto, 5000);
  if (texto.length < 10) return res.status(400).send(pagina('Falta el mensaje', '<h1 class="error">Falta el mensaje</h1><p>Vuelva atrás y escriba la respuesta.</p>'));
  const ventas = buzonVentas(datos);
  try {
    await email.enviarConFallback({
      from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
      to: datos.email,
      bcc: ventas,
      replyTo: ventas,
      subject: asunto,
      text: texto,
      html: `<div style="font-family:Arial,sans-serif;font-size:15px;color:#1e293b;line-height:1.55;white-space:pre-wrap">${textoAHtml(texto)}</div>`,
    });
  } catch (err) {
    console.error('[contacto] No se pudo enviar la respuesta:', err.message);
    return responderErrorPublico(res, 502, pagina('No se pudo enviar', `<h1 class="error">No se pudo enviar la respuesta</h1><p>Intente de nuevo en unos minutos o responda desde su correo con el botón «Responder».</p>`));
  }
  respuestasEnviadas.set(firma, Date.now());
  const ahora = Date.now();
  if (respuestasEnviadas.size > 5000) for (const [k, v] of respuestasEnviadas) if (ahora - v > VIGENCIA_RESPUESTA_MS) respuestasEnviadas.delete(k);
  return res.send(pagina('Respuesta enviada', `<h1 class="ok">✓ Respuesta enviada</h1><p>Se envió a <strong>${escapar(datos.email)}</strong>. Se envió una copia oculta a ${escapar(ventas)}.</p><p class="nota">Ya puede cerrar esta página.</p>`));
});

// Para las pruebas.
router._interno = { validarSolicitud, armarCorreo, armarAcuse, armarRespuestaSugerida, primerNombre, firmarRespuesta, verificarRespuesta, reiniciarLimites: () => { porIp.clear(); acusesEnviados.clear(); respuestasEnviadas.clear(); global = { n: 0, hasta: 0 }; } };

module.exports = router;
