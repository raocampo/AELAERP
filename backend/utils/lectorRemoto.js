// ====================================
// utils/lectorRemoto.js — Celular como lector de código de barras
// ====================================
// El computador abre una "sesión de lector" y muestra un QR con un enlace
// secreto. El celular abre ese enlace, lee códigos con su cámara y los envía;
// el computador los recibe (consulta larga) y los coloca en la pantalla abierta
// (POS, factura, compra, etiquetas...).
//
// Todo vive en memoria: una sesión no guarda datos de la empresa, solo los
// últimos códigos leídos. Si el servidor se reinicia, el computador recibe
// "sesión no encontrada" y se vuelve a vincular con un QR nuevo.
//
// El token del enlace es la única credencial del celular: 24 bytes aleatorios,
// caduca en 12 horas y solo permite ENVIAR códigos a esa sesión (no lee nada).
const crypto = require('crypto');
const { EventEmitter } = require('events');

const DURACION_MS = 12 * 60 * 60 * 1000;   // vigencia de una sesión
const MAX_CODIGOS = 200;                    // códigos que se conservan por sesión
const MAX_SESIONES_POR_DUENO = 3;           // computadores vinculados por usuario
const CELULAR_ACTIVO_MS = 45 * 1000;        // "conectado" si envió señal hace poco
const COMPUTADOR_ACTIVO_MS = 60 * 1000;     // el PC consulta cada ≤25 s mientras escucha
// Los QR de activos fijos traen un enlace completo (…/activos-fijos?codigo=AF-00001).
const LARGO_MAX_CODIGO = 300;

const sesiones = new Map();   // id -> sesión
const porToken = new Map();   // token -> id
const eventos = new EventEmitter();
eventos.setMaxListeners(0);

function ahora() { return Date.now(); }

function limpiarVencidas(t = ahora()) {
  for (const [id, s] of sesiones) {
    if (t > s.expira) eliminar(id);
  }
}

function eliminar(id) {
  const s = sesiones.get(id);
  if (!s) return false;
  sesiones.delete(id);
  porToken.delete(s.token);
  eventos.emit(`cambio:${id}`);
  return true;
}

/** Normaliza lo leído: sin espacios ni caracteres de control. null si no es válido. */
function normalizarCodigo(valor) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return null;
  // eslint-disable-next-line no-control-regex
  const codigo = String(valor).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!codigo || codigo.length > LARGO_MAX_CODIGO) return null;
  return codigo;
}

/**
 * Crea una sesión para `dueno` (cadena "tenant:usuarioId"). Si el usuario ya
 * tiene el máximo, se descarta la más antigua.
 */
function crearSesion(dueno, { etiqueta = '', empresaId = null, db = null, tenantSlug = null } = {}) {
  limpiarVencidas();
  const propias = [...sesiones.values()].filter((s) => s.dueno === dueno)
    .sort((a, b) => a.creada - b.creada);
  while (propias.length >= MAX_SESIONES_POR_DUENO) eliminar(propias.shift().id);

  const id = crypto.randomBytes(12).toString('hex');
  const token = crypto.randomBytes(24).toString('base64url');
  const t = ahora();
  const sesion = {
    id, token, dueno,
    etiqueta: String(etiqueta || '').slice(0, 60),
    creada: t,
    expira: t + DURACION_MS,
    ultimoCelular: 0,
    ultimoComputador: t,
    empresaId, tenantSlug,
    db,              // cliente Prisma del tenant (para mostrar el producto en el celular)
    secuencia: 0,
    codigos: [],
  };
  sesiones.set(id, sesion);
  porToken.set(token, id);
  return sesion;
}

function obtenerPorId(id, dueno) {
  const s = sesiones.get(String(id || ''));
  if (!s || s.dueno !== dueno) return null;
  if (ahora() > s.expira) { eliminar(s.id); return null; }
  return s;
}

function obtenerPorToken(token) {
  const id = porToken.get(String(token || ''));
  if (!id) return null;
  const s = sesiones.get(id);
  if (!s) return null;
  if (ahora() > s.expira) { eliminar(s.id); return null; }
  return s;
}

function cerrarSesion(id, dueno) {
  const s = obtenerPorId(id, dueno);
  if (!s) return false;
  return eliminar(s.id);
}

/** El celular avisa que sigue conectado (al abrir la página y cada cierto tiempo). */
function senalCelular(sesion) {
  const estabaConectado = celularConectado(sesion);
  sesion.ultimoCelular = ahora();
  if (!estabaConectado) eventos.emit(`cambio:${sesion.id}`);
}

/** El computador está escuchando (consulta larga en curso o reciente). */
function senalComputador(sesion) {
  sesion.ultimoComputador = ahora();
}

function computadorConectado(sesion) {
  return ahora() - sesion.ultimoComputador < COMPUTADOR_ACTIVO_MS;
}

function celularConectado(sesion) {
  return Boolean(sesion.ultimoCelular) && ahora() - sesion.ultimoCelular < CELULAR_ACTIVO_MS;
}

/** Agrega un código leído por el celular. Devuelve el registro o null si no es válido. */
function agregarCodigo(sesion, valor) {
  const codigo = normalizarCodigo(valor);
  if (!codigo) return null;
  sesion.ultimoCelular = ahora();
  sesion.secuencia += 1;
  const registro = { n: sesion.secuencia, codigo, t: sesion.ultimoCelular };
  sesion.codigos.push(registro);
  if (sesion.codigos.length > MAX_CODIGOS) sesion.codigos.splice(0, sesion.codigos.length - MAX_CODIGOS);
  eventos.emit(`cambio:${sesion.id}`);
  return registro;
}

function codigosDesde(sesion, desde) {
  const n = Number(desde) || 0;
  return sesion.codigos.filter((c) => c.n > n);
}

function estado(sesion, desde) {
  return {
    activa: sesiones.has(sesion.id),
    celularConectado: celularConectado(sesion),
    ultimo: sesion.secuencia,
    expira: new Date(sesion.expira).toISOString(),
    codigos: codigosDesde(sesion, desde),
  };
}

/**
 * Espera hasta `esperaMs` a que haya códigos nuevos (o cambie la conexión del
 * celular) y resuelve con el estado. Devuelve también una función para cancelar
 * la espera si el cliente se desconecta.
 */
function esperarCambios(sesion, desde, esperaMs) {
  let cancelar = () => {};
  const promesa = new Promise((resolve) => {
    const inicial = estado(sesion, desde);
    if (inicial.codigos.length || esperaMs <= 0) { resolve(inicial); return; }
    const evento = `cambio:${sesion.id}`;
    let timer;
    const terminar = () => {
      clearTimeout(timer);
      eventos.removeListener(evento, alCambiar);
      resolve(estado(sesion, desde));
    };
    function alCambiar() { terminar(); }
    eventos.on(evento, alCambiar);
    // Al vencer la espera se responde igual (con el estado de conexión al día).
    timer = setTimeout(terminar, esperaMs);
    cancelar = () => {
      clearTimeout(timer);
      eventos.removeListener(evento, alCambiar);
    };
  });
  return { promesa, cancelar: () => cancelar() };
}

// Limpieza periódica (no mantiene vivo el proceso).
setInterval(() => limpiarVencidas(), 10 * 60 * 1000).unref();

module.exports = {
  crearSesion,
  obtenerPorId,
  obtenerPorToken,
  cerrarSesion,
  senalCelular,
  celularConectado,
  senalComputador,
  computadorConectado,
  agregarCodigo,
  codigosDesde,
  estado,
  esperarCambios,
  normalizarCodigo,
  _interno: { sesiones, porToken, limpiarVencidas, DURACION_MS, MAX_SESIONES_POR_DUENO, MAX_CODIGOS },
};
