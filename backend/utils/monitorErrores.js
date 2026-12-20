// ====================================
// utils/monitorErrores.js — AELA (2026-12-20)
// Monitoreo de errores de producción sin servicios externos.
//
// El 20-dic la página pública de la orden respondía 500 a todos los clientes y
// nadie se enteró hasta que un cliente lo mostró. Ahora toda respuesta con
// estado >= 500 queda registrada con su ruta, el error (y su stack) que la
// ruta escribió con console.error, el tenant, la empresa y el usuario:
//   • en memoria, las últimas 200 (GET /api/superadmin/errores);
//   • aviso por correo a soporte (SMTP_SOPORTE), como máximo una vez por hora
//     por el mismo error y 20 por hora en total. Solo en producción
//     (NODE_ENV=production) y si ALERTAS_ERRORES no es "off".
// Las rutas ya capturan sus errores con console.error(contexto, error): se
// asocia ese error al request con AsyncLocalStorage, sin tocar cada ruta.
// ====================================
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();
const MAX_REGISTROS = 200;
const VENTANA_MS = 60 * 60 * 1000;
const MAX_CORREOS_HORA = 20;

const registros = [];
const ultimoCorreoPorFirma = new Map();
let correosVentana = { desde: Date.now(), n: 0 };
let consolaParcheada = false;
let enviarCorreo = null; // inyectable en pruebas

// /api/servicio-tecnico/ordenes/123/anticipos → /api/servicio-tecnico/ordenes/:n/anticipos
function normalizarRuta(ruta) {
  return String(ruta || '')
    .split('?')[0]
    .replace(/\/\d+(?=\/|$)/g, '/:n')
    .replace(/\/[A-Z0-9]{8,}(?=\/|$)/g, '/:codigo')
    .slice(0, 200);
}

function firmaDe(r) {
  return `${r.metodo} ${r.ruta} ${String(r.mensaje || '').slice(0, 120)}`;
}

function primerError(args) {
  for (const a of args) {
    if (a instanceof Error) return a;
    if (a && typeof a === 'object' && typeof a.message === 'string') return a;
  }
  return null;
}

function parchearConsola() {
  if (consolaParcheada) return;
  consolaParcheada = true;
  const original = console.error.bind(console);
  console.error = (...args) => {
    const store = als.getStore();
    if (store && !store.error) {
      const e = primerError(args);
      if (e) store.error = e;
      else if (!store.texto) store.texto = args.map((a) => (typeof a === 'string' ? a : '')).join(' ').trim().slice(0, 500);
    }
    original(...args);
  };
}

async function avisar(registro, firma) {
  if (process.env.NODE_ENV !== 'production' || process.env.ALERTAS_ERRORES === 'off') return false;
  const ahora = Date.now();
  if (ahora - (ultimoCorreoPorFirma.get(firma) || 0) < VENTANA_MS) return false;
  if (ahora - correosVentana.desde > VENTANA_MS) correosVentana = { desde: ahora, n: 0 };
  if (correosVentana.n >= MAX_CORREOS_HORA) return false;
  ultimoCorreoPorFirma.set(firma, ahora);
  correosVentana.n += 1;
  const enviar = enviarCorreo || require('./email').enviarAlertaSoporte;
  const lineas = [
    `Error ${registro.status} en ${registro.metodo} ${registro.ruta}`,
    `Fecha: ${registro.fecha}`,
    registro.tenant ? `Tenant: ${registro.tenant}` : null,
    registro.empresaId ? `Empresa: ${registro.empresaId}` : null,
    registro.usuarioId ? `Usuario: ${registro.usuarioId}` : null,
    `Mensaje: ${registro.mensaje || '(sin mensaje)'}`,
    registro.stack ? `\n${registro.stack}` : null,
    '\nNo se volverá a avisar este mismo error durante una hora. Ver GET /api/superadmin/errores.',
  ].filter(Boolean);
  await enviar({ asunto: `Error ${registro.status}: ${registro.metodo} ${registro.ruta}`, mensaje: lineas.join('\n') });
  return true;
}

function registrar(datos) {
  const registro = {
    fecha: new Date().toISOString(),
    metodo: datos.metodo || '-',
    ruta: normalizarRuta(datos.ruta),
    status: datos.status || 500,
    mensaje: datos.mensaje ? String(datos.mensaje).slice(0, 500) : null,
    stack: datos.stack ? String(datos.stack).split('\n').slice(0, 12).join('\n').slice(0, 2000) : null,
    tenant: datos.tenant || null,
    empresaId: datos.empresaId || null,
    usuarioId: datos.usuarioId || null,
  };
  registros.push(registro);
  if (registros.length > MAX_REGISTROS) registros.splice(0, registros.length - MAX_REGISTROS);
  avisar(registro, firmaDe(registro)).catch(() => {});
  return registro;
}

// Middleware: va primero en app.js.
function middlewareMonitor(req, res, next) {
  parchearConsola();
  const store = { error: null, texto: null };
  res.on('finish', () => {
    if (res.statusCode < 500) return;
    registrar({
      metodo: req.method,
      ruta: req.originalUrl || req.url,
      status: res.statusCode,
      mensaje: store.error?.message || store.texto || res.statusMessage,
      stack: store.error?.stack || null,
      tenant: req.tenant?.slug || null,
      empresaId: req.empresa?.id || null,
      usuarioId: req.usuario?.id || null,
    });
  });
  als.run(store, next);
}

// Errores fuera de un request (promesas sin catch).
function vigilarProceso() {
  process.on('unhandledRejection', (razon) => {
    registrar({ metodo: 'PROCESO', ruta: 'unhandledRejection', status: 500, mensaje: razon?.message || String(razon), stack: razon?.stack });
  });
}

// Resumen agrupado por error, del más reciente al más antiguo.
function resumen() {
  const grupos = new Map();
  for (const r of registros) {
    const f = firmaDe(r);
    const g = grupos.get(f) || { metodo: r.metodo, ruta: r.ruta, status: r.status, mensaje: r.mensaje, veces: 0, primera: r.fecha, ultima: r.fecha, tenants: new Set(), ejemplo: r };
    g.veces += 1;
    g.ultima = r.fecha;
    g.ejemplo = r;
    if (r.tenant) g.tenants.add(r.tenant);
    grupos.set(f, g);
  }
  return [...grupos.values()]
    .map((g) => ({ ...g, tenants: [...g.tenants] }))
    .sort((a, b) => (a.ultima < b.ultima ? 1 : -1));
}

module.exports = {
  middlewareMonitor,
  vigilarProceso,
  registrar,
  resumen,
  normalizarRuta,
  _interno: {
    registros,
    reiniciar: () => { registros.length = 0; ultimoCorreoPorFirma.clear(); correosVentana = { desde: Date.now(), n: 0 }; },
    setEnviarCorreo: (fn) => { enviarCorreo = fn; },
  },
};
