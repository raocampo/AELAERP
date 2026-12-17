// ====================================
// utils/agenteImpresion.js — Agente de impresión para impresoras de red local
// ====================================
// El servidor corre en la nube y NO puede llegar a una impresora con IP
// privada del local (192.168.x.x). El "Agente de impresión AELA" es un
// programa pequeño que corre en un computador del local: se conecta HACIA
// el servidor (no hay que abrir puertos), recoge los tickets pendientes y los
// envía a la impresora por la red local (TCP 9100).
//
// Así cualquier equipo que use AELA (PC, tablet o celular, desde la web o la
// app) imprime en la impresora del local sin estar conectado a ella.
//
// Diseño:
//  - Una clave por empresa: "aimp.<empresaId>.<tenantSlug|->.<secreto>".
//    En la BD se guarda solo el SHA-256 (configuracion_sistema.agenteImpresionTokenHash).
//  - La cola vive en memoria: un ticket dura segundos. Si el servidor se
//    reinicia, el usuario simplemente vuelve a imprimir.
//  - "Conectado" = el agente consultó en los últimos 45 s (long-poll de 25 s).
//  - Si no hay agente conectado, se usa el envío directo de siempre
//    (impresoras con IP pública o servidor en la misma red).
const crypto = require('crypto');

const SENAL_VIGENTE_MS = 45 * 1000;
const ESPERA_RESULTADO_MS = 20 * 1000;
const ESPERA_MAX_LONG_POLL_MS = 25 * 1000;
const MAX_BYTES_TRABAJO = 1024 * 1024; // 1 MB
const MAX_COLA = 50;

/** clave de agente → { ultimaSenal, version, equipo, cola: [], esperando: [] } */
const agentes = new Map();
/** id de trabajo → { clave, resolver, rechazar, timer } */
const pendientes = new Map();

function claveDe(empresaId, tenantSlug) {
  return `${tenantSlug || '-'}:${empresaId}`;
}

/** Clave de la empresa del request (después de proteger + tenant). */
function claveDeRequest(req) {
  return claveDe(req.empresa?.id ?? req.usuario?.empresaId, req.tenant?.slug);
}

function estadoAgente(clave) {
  const a = agentes.get(clave);
  return {
    conectado: Boolean(a && Date.now() - a.ultimaSenal < SENAL_VIGENTE_MS),
    ultimaSenal: a?.ultimaSenal ? new Date(a.ultimaSenal).toISOString() : null,
    version: a?.version || null,
    equipo: a?.equipo || null,
    enCola: a?.cola.length || 0,
  };
}

function conectado(clave) {
  return Boolean(clave) && estadoAgente(clave).conectado;
}

function registro(clave) {
  let a = agentes.get(clave);
  if (!a) { a = { ultimaSenal: 0, version: null, equipo: null, cola: [], esperando: [] }; agentes.set(clave, a); }
  return a;
}

function despertar(a) {
  const esperando = a.esperando.splice(0);
  for (const w of esperando) w();
}

/**
 * Pone un trabajo en la cola del agente y espera el resultado.
 * @returns {Promise<void>} se resuelve cuando el agente confirma la impresión.
 */
function encolar(clave, { ip, puerto = 9100, datos, descripcion = 'ticket' }, esperaMs = ESPERA_RESULTADO_MS) {
  const buffer = Buffer.isBuffer(datos) ? datos : Buffer.from(datos || []);
  if (!buffer.length) return Promise.reject(new Error('El ticket está vacío.'));
  if (buffer.length > MAX_BYTES_TRABAJO) return Promise.reject(new Error('El ticket es demasiado grande.'));
  const a = registro(clave);
  if (a.cola.length >= MAX_COLA) return Promise.reject(new Error('Hay demasiados tickets en espera. Revise el Agente de impresión.'));

  const id = crypto.randomBytes(12).toString('hex');
  const trabajo = { id, ip: String(ip || '').trim(), puerto: Number(puerto) || 9100, datos: buffer.toString('base64'), descripcion, creado: Date.now() };

  return new Promise((resolver, rechazar) => {
    const timer = setTimeout(() => {
      pendientes.delete(id);
      const i = a.cola.findIndex((t) => t.id === id);
      if (i >= 0) a.cola.splice(i, 1);
      rechazar(new Error('El Agente de impresión no respondió a tiempo. Revise que el computador del agente esté encendido y conectado.'));
    }, esperaMs);
    if (typeof timer.unref === 'function') timer.unref();
    pendientes.set(id, { clave, resolver, rechazar, timer });
    a.cola.push(trabajo);
    despertar(a);
  });
}

/**
 * El agente pide trabajos. Responde de inmediato si hay; si no, espera hasta
 * `esperaMs` (long-poll). Registra la señal de vida del agente.
 */
async function tomarTrabajos(clave, { esperaMs = ESPERA_MAX_LONG_POLL_MS, version, equipo } = {}) {
  const a = registro(clave);
  a.ultimaSenal = Date.now();
  if (version) a.version = String(version).slice(0, 20);
  if (equipo) a.equipo = String(equipo).slice(0, 60);
  if (!a.cola.length && esperaMs > 0) {
    await new Promise((res) => {
      const t = setTimeout(res, Math.min(esperaMs, ESPERA_MAX_LONG_POLL_MS));
      if (typeof t.unref === 'function') t.unref();
      a.esperando.push(() => { clearTimeout(t); res(); });
    });
    a.ultimaSenal = Date.now();
  }
  return a.cola.splice(0);
}

/** El agente informa cómo le fue con un trabajo. */
function reportar(clave, id, { ok, error } = {}) {
  const p = pendientes.get(id);
  if (!p || p.clave !== clave) return false;
  pendientes.delete(id);
  clearTimeout(p.timer);
  if (ok) p.resolver();
  else p.rechazar(new Error(`La impresora no recibió el ticket: ${String(error || 'error desconocido').slice(0, 200)}`));
  return true;
}

// ── Claves ─────────────────────────────────────────────────────────────
const hash = (token) => crypto.createHash('sha256').update(String(token)).digest('hex');

function generarClave(empresaId, tenantSlug) {
  const secreto = crypto.randomBytes(24).toString('base64url');
  const token = `aimp.${empresaId}.${tenantSlug || '-'}.${secreto}`;
  return { token, hash: hash(token) };
}

/** Separa la clave: { empresaId, tenantSlug } o null si el formato no sirve. */
function leerClave(token) {
  const m = /^aimp\.(\d{1,9})\.([a-z0-9-]{1,63})\.([A-Za-z0-9_-]{20,64})$/.exec(String(token || '').trim());
  if (!m) return null;
  return { empresaId: Number(m[1]), tenantSlug: m[2] === '-' ? null : m[2] };
}

/** Compara la clave con el hash guardado, en tiempo constante. */
function claveValida(token, hashGuardado) {
  if (!hashGuardado || typeof hashGuardado !== 'string' || hashGuardado.length !== 64) return false;
  const a = Buffer.from(hash(token), 'hex');
  const b = Buffer.from(hashGuardado, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** IP privada (red del local): 10/8, 172.16/12, 192.168/16, 169.254/16, 127/8. */
function esIpPrivada(ip) {
  const p = String(ip || '').trim().split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
}

function reiniciar() {
  for (const p of pendientes.values()) clearTimeout(p.timer);
  pendientes.clear();
  for (const a of agentes.values()) despertar(a);
  agentes.clear();
}

module.exports = {
  claveDe, claveDeRequest, estadoAgente, conectado, encolar, tomarTrabajos, reportar,
  generarClave, leerClave, claveValida, esIpPrivada,
  _interno: { reiniciar, SENAL_VIGENTE_MS },
};
