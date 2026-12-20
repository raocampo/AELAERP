// ====================================
// utils/avisosCliente.js — AELA (2026-12-20)
// Avisos automáticos al cliente del taller, sin costo:
//   • notificación push del navegador en su celular (el cliente la activa en
//     la página de su orden; estándar Web Push con claves VAPID, sin Meta ni
//     intermediarios);
//   • correo, si el cliente tiene correo registrado.
// El WhatsApp manual (wa.me) sigue igual. WhatsApp automático (Cloud API) se
// dejó para más adelante por costo.
//
// Se avisa cuando la orden pasa a: espera de aprobación (presupuesto), espera
// de repuesto, listo o no reparado. Todo en segundo plano: un aviso que falla
// nunca rompe el cambio de estado. Opción equiposOpciones.avisosClienteAutomaticos.
// ====================================
const webpush = require('web-push');
const { cifrar, descifrar } = require('./cifrado');

const EVENTOS = {
  ESPERA_APROBACION: {
    titulo: (o) => `Presupuesto listo — orden N.° ${o.numero}`,
    texto: (o) => `Revisamos su ${o.equipoTxt}. Vea el presupuesto y apruébelo o recházelo desde el enlace.`,
  },
  ESPERA_REPUESTO: {
    titulo: (o) => `Esperando repuesto — orden N.° ${o.numero}`,
    texto: (o) => `Su ${o.equipoTxt} espera un repuesto. Le avisaremos cuando continúe la reparación.`,
  },
  LISTO: {
    titulo: (o) => `¡Su equipo está listo! — orden N.° ${o.numero}`,
    texto: (o) => `Su ${o.equipoTxt} está listo para retirar${o.totalTxt ? `. Valor a pagar: ${o.totalTxt}` : ''}.`,
  },
  NO_REPARADO: {
    titulo: (o) => `Puede retirar su equipo — orden N.° ${o.numero}`,
    texto: (o) => `No fue posible reparar su ${o.equipoTxt}. Puede pasar a retirarlo.`,
  },
};
const ESTADOS_CON_AVISO = Object.keys(EVENTOS);

let clienteWebPush = webpush; // inyectable en pruebas
let enviarCorreo = null; // inyectable en pruebas

// Claves VAPID: variables de entorno o, si no hay, las de esta base (se
// crean solas la primera vez). Cache por base.
const cacheClaves = new WeakMap();
async function clavesVapid(db) {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    return { publica: process.env.VAPID_PUBLIC_KEY, privada: process.env.VAPID_PRIVATE_KEY };
  }
  if (cacheClaves.has(db)) return cacheClaves.get(db);
  let fila = await db.claves_push.findFirst({ orderBy: { id: 'asc' } });
  if (!fila) {
    const k = webpush.generateVAPIDKeys();
    await db.claves_push.create({ data: { publica: k.publicKey, privada: cifrar(k.privateKey) } });
    // Si dos procesos la crearon a la vez, todos usan la primera.
    fila = await db.claves_push.findFirst({ orderBy: { id: 'asc' } });
  }
  const claves = { publica: fila.publica, privada: descifrar(fila.privada) };
  cacheClaves.set(db, claves);
  return claves;
}

function validarSuscripcion(sub) {
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  if (!/^https:\/\/[^\s]{10,}$/.test(endpoint) || endpoint.length > 2000) return null;
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(p256dh) || !/^[A-Za-z0-9_-]{8,100}$/.test(auth)) return null;
  return { endpoint, p256dh, auth };
}

async function suscribir(db, { empresaId, ordenId, suscripcion, url = null, userAgent = null }) {
  const s = validarSuscripcion(suscripcion);
  if (!s) return null;
  const total = await db.ordenes_avisos_suscripciones.count({ where: { ordenId } });
  const existente = await db.ordenes_avisos_suscripciones.findFirst({ where: { ordenId, endpoint: s.endpoint } });
  if (existente) {
    return db.ordenes_avisos_suscripciones.update({ where: { id: existente.id }, data: { p256dh: s.p256dh, auth: s.auth, fallos: 0 } });
  }
  if (total >= 10) return null; // tope por orden
  return db.ordenes_avisos_suscripciones.create({
    data: {
      empresaId, ordenId, ...s,
      url: url ? String(url).slice(0, 400) : null,
      userAgent: userAgent ? String(userAgent).slice(0, 300) : null,
    },
  });
}

async function desuscribir(db, { ordenId, endpoint }) {
  const r = await db.ordenes_avisos_suscripciones.deleteMany({ where: { ordenId, endpoint: String(endpoint || '') } });
  return r.count;
}

// Enlace público de la orden (para el correo y el clic en la notificación).
function urlOrden(codigo, { slug = null, base = null } = {}) {
  const b = String(base || process.env.FRONTEND_URL || '').split(',')[0].trim().replace(/\/$/, '');
  if (!b || !codigo) return null;
  return `${b}/estado-orden/${slug ? `${encodeURIComponent(slug)}/` : ''}${encodeURIComponent(codigo)}`;
}

const dinero = (n) => `$${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2)}`;

/**
 * Avisa al cliente del nuevo estado de su orden. Devuelve { push, correo }
 * con cuántos se enviaron. No lanza errores.
 */
async function avisarCliente(db, { orden, estado, slug = null, totalOrden = null }) {
  const resultado = { push: 0, correo: 0 };
  try {
    const evento = EVENTOS[estado];
    if (!evento || !orden) return resultado;
    const [config, cliente, equipo, empresa] = await Promise.all([
      db.configuracion_sistema.findFirst({ where: { empresaId: orden.empresaId }, select: { equiposOpciones: true } }),
      db.clientes.findFirst({ where: { id: orden.clienteId }, select: { razonSocial: true, email: true } }),
      db.equipos.findFirst({ where: { id: orden.equipoId }, select: { marca: true, modelo: true } }),
      db.empresas.findFirst({ where: { id: orden.empresaId }, select: { razonSocial: true, nombreComercial: true } }),
    ]);
    const opciones = config?.equiposOpciones && typeof config.equiposOpciones === 'object' ? config.equiposOpciones : {};
    if (opciones.avisosClienteAutomaticos === false) return resultado;
    const datos = {
      numero: orden.numero,
      equipoTxt: [equipo?.marca, equipo?.modelo].filter(Boolean).join(' ') || 'equipo',
      totalTxt: totalOrden > 0 ? dinero(totalOrden) : null,
    };
    const titulo = evento.titulo(datos);
    const texto = evento.texto(datos);
    const enlace = urlOrden(orden.codigoConsulta, { slug });
    const negocio = empresa?.nombreComercial || empresa?.razonSocial || 'AELA';

    // 1. Push a los celulares suscritos.
    const subs = await db.ordenes_avisos_suscripciones.findMany({ where: { ordenId: orden.id } });
    if (subs.length) {
      const claves = await clavesVapid(db);
      const opcionesPush = {
        vapidDetails: { subject: process.env.VAPID_SUBJECT || 'mailto:info@corpsimtelec.com', publicKey: claves.publica, privateKey: claves.privada },
        TTL: 3 * 24 * 3600,
      };
      for (const s of subs) {
        const carga = JSON.stringify({ titulo: `${negocio}: ${titulo}`, texto, url: s.url || enlace || '/', etiqueta: `orden-${orden.id}` });
        try {
          await clienteWebPush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, carga, opcionesPush);
          resultado.push += 1;
          await db.ordenes_avisos_suscripciones.update({ where: { id: s.id }, data: { ultimoEnvioEn: new Date(), fallos: 0 } });
        } catch (e) {
          // 404/410: el celular canceló la suscripción → se borra.
          if (e?.statusCode === 404 || e?.statusCode === 410 || s.fallos >= 4) {
            await db.ordenes_avisos_suscripciones.delete({ where: { id: s.id } }).catch(() => {});
          } else {
            await db.ordenes_avisos_suscripciones.update({ where: { id: s.id }, data: { fallos: { increment: 1 } } }).catch(() => {});
          }
        }
      }
    }

    // 2. Correo, si el cliente lo tiene.
    if (cliente?.email && opciones.avisosClienteCorreo !== false) {
      const enviar = enviarCorreo || require('./email').enviarConFallback;
      await enviar({
        from: process.env.SMTP_FROM || 'AELA ERP <info@corpsimtelec.com>',
        to: cliente.email,
        subject: `${negocio}: ${titulo}`,
        text: [`Hola ${(cliente.razonSocial || '').split(' ')[0] || ''},`, '', texto, enlace ? `\nVea su orden aquí: ${enlace}` : '', '', negocio].join('\n'),
      });
      resultado.correo = 1;
    }
  } catch (e) {
    console.warn('avisosCliente:', e?.message || e);
  }
  return resultado;
}

// Para llamar tras confirmar el cambio de estado, sin esperar.
function avisarClienteEnSegundoPlano(db, args) {
  if (!ESTADOS_CON_AVISO.includes(args?.estado)) return;
  setImmediate(() => { avisarCliente(db, args).catch(() => {}); });
}

module.exports = {
  ESTADOS_CON_AVISO,
  EVENTOS,
  clavesVapid,
  validarSuscripcion,
  suscribir,
  desuscribir,
  urlOrden,
  avisarCliente,
  avisarClienteEnSegundoPlano,
  _interno: {
    setWebPush: (w) => { clienteWebPush = w || webpush; },
    setEnviarCorreo: (fn) => { enviarCorreo = fn; },
  },
};
