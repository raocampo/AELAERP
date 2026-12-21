#!/usr/bin/env node
// ====================================================================
// AELA ERP — Agente de impresión
// ====================================================================
// Corre en un computador del local. En Windows se usa el programa
// aela-agente-impresion.exe (no necesita Node.js; se arma con
// scripts/agente-impresion/construir-exe.js). En Mac o Linux, este mismo
// archivo con Node.js 18+.
// Recoge los tickets que AELA tiene pendientes y los envía a la impresora
// térmica de la red local (TCP, puerto 9100). Así cualquier equipo que use
// AELA (computador, tablet o celular) imprime en esa impresora.
//
// No abre puertos: es el agente el que se conecta al servidor de AELA.
//
// Primera vez (la clave se genera en AELA → Configuración → Impresión):
//   Windows: doble clic en aela-agente-impresion.exe y pegar la clave.
//   Mac/Linux: node aela-agente-impresion.cjs --clave aimp.XXXX
// Luego basta con abrirlo de nuevo (la clave queda guardada).
//
// Opciones:
//   --clave <clave>        clave del agente (se guarda en aela-agente-config.json)
//   --servidor <url>       API de AELA (por defecto la de producción)
//   --permitir <ips>       IPs públicas adicionales permitidas, separadas por coma
//   --puertos <lista>      puertos permitidos (por defecto 9100-9109)
//   --inicio-windows       arrancar solo al encender Windows
//   --quitar-inicio        dejar de arrancar solo con Windows
//   --version              mostrar la versión
//
// Seguridad: solo envía a IPs de la red local (192.168.x.x, 10.x.x.x,
// 172.16-31.x.x) y a los puertos de impresora, salvo que se permita otra cosa.
// ====================================================================
'use strict';

const net = require('net');
const os = require('os');
const fs = require('fs');
const path = require('path');

const VERSION = '1.1.0';
const SERVIDOR_POR_DEFECTO = 'https://aelaerp-production.up.railway.app/api';

// Empaquetado como .exe (Node "single executable application"): la
// configuración va junto al .exe, no en la carpeta temporal del script.
let ES_EXE = false;
try { ES_EXE = require('node:sea').isSea(); } catch { /* Node sin SEA */ }
const CARPETA = ES_EXE ? path.dirname(process.execPath) : __dirname;
const ARCHIVO_CONFIG = path.join(CARPETA, 'aela-agente-config.json');
const NOMBRE_INICIO = 'AELA Agente de impresion.cmd';

function log(...args) {
  console.log(`[${new Date().toLocaleString()}]`, ...args);
}

function leerArgs(argv) {
  const r = {};
  for (let i = 0; i < argv.length; i += 1) {
    const m = /^--([\w-]+)$/.exec(argv[i]);
    if (m) { r[m[1]] = argv[i + 1]; i += 1; }
  }
  return r;
}

function rangoPuertos(texto) {
  const set = new Set();
  for (const parte of String(texto || '9100-9109').split(',')) {
    const [a, b] = parte.trim().split('-').map(Number);
    if (!Number.isInteger(a)) continue;
    for (let p = a; p <= (Number.isInteger(b) ? b : a) && p <= 65535; p += 1) set.add(p);
  }
  return set;
}

function esIpPrivada(ip) {
  const p = String(ip || '').trim().split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  return p[0] === 10 || p[0] === 127 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31)
    || (p[0] === 192 && p[1] === 168) || (p[0] === 169 && p[1] === 254);
}

/** Saca la clave (aimp.…) de lo que pegó el usuario: la clave sola o el comando completo. */
function extraerClave(texto) {
  const m = /aimp\.[A-Za-z0-9._~-]+/.exec(String(texto || ''));
  return m ? m[0].replace(/[.]+$/, '') : null;
}

/** Contenido y ruta del archivo de la carpeta Inicio de Windows que arranca el agente. */
function archivoInicioWindows({ appData = process.env.APPDATA, exe = process.execPath, script = __filename, esExe = ES_EXE } = {}) {
  if (!appData) return null;
  const ruta = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', NOMBRE_INICIO);
  const orden = esExe ? `start "AELA Agente" /min "${exe}"` : `start "AELA Agente" /min "${exe}" "${script}"`;
  return { ruta, contenido: `@echo off\r\nREM Arranca el Agente de impresion de AELA al iniciar Windows\r\n${orden}\r\n` };
}

function activarInicioWindows(activar) {
  const a = archivoInicioWindows();
  if (!a) return false;
  try {
    if (activar) fs.writeFileSync(a.ruta, a.contenido);
    else if (fs.existsSync(a.ruta)) fs.unlinkSync(a.ruta);
    return true;
  } catch (err) {
    log(`No se pudo ${activar ? 'activar' : 'quitar'} el inicio con Windows: ${err.message}`);
    return false;
  }
}

function preguntar(texto) {
  return new Promise((resolve) => {
    const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
    rl.question(texto, (r) => { rl.close(); resolve(String(r || '').trim()); });
  });
}

// Con doble clic la ventana se cierra al terminar: dejar leer el mensaje.
async function pausaSiEsExe() {
  if (ES_EXE && process.stdin.isTTY) await preguntar('Presione Enter para cerrar…');
}

/** ¿El agente puede enviar a este destino? Devuelve null si sí, o el motivo. */
function validarDestino(ip, puerto, { permitidas = [], puertos = rangoPuertos() } = {}) {
  if (!esIpPrivada(ip) && !permitidas.includes(ip)) return `La IP ${ip} no es de la red local (use --permitir para autorizarla).`;
  if (!puertos.has(Number(puerto))) return `El puerto ${puerto} no está permitido (use --puertos).`;
  return null;
}

function enviarAImpresora(ip, puerto, buffer, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: ip, port: Number(puerto) });
    socket.setTimeout(timeoutMs);
    socket.on('connect', () => {
      socket.write(buffer, () => setTimeout(() => { socket.end(); resolve(); }, 300));
    });
    socket.on('timeout', () => { socket.destroy(); reject(new Error(`sin respuesta de ${ip}:${puerto}`)); });
    socket.on('error', (err) => { socket.destroy(); reject(new Error(`${err.code || err.message} en ${ip}:${puerto}`)); });
  });
}

function crearCliente({ servidor, clave, fetchImpl = globalThis.fetch }) {
  const partes = String(clave).split('.');
  const tenant = partes[2] && partes[2] !== '-' ? partes[2] : null;
  const cabeceras = {
    Authorization: `Bearer ${clave}`,
    'X-Agente-Version': VERSION,
    'X-Agente-Equipo': os.hostname().slice(0, 60),
    ...(tenant ? { 'X-Tenant-Slug': tenant } : {}),
  };
  const base = String(servidor).replace(/\/+$/, '');
  return {
    async pedirTrabajos(esperaMs = 25000) {
      const r = await fetchImpl(`${base}/agente-impresion/trabajos?espera=${esperaMs}`, { headers: cabeceras });
      const j = await r.json().catch(() => ({}));
      if (r.status === 401) { const e = new Error(j.error || 'Clave no válida'); e.fatal = true; throw e; }
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      return j.data || [];
    },
    async reportar(id, resultado) {
      await fetchImpl(`${base}/agente-impresion/trabajos/${encodeURIComponent(id)}/resultado`, {
        method: 'POST',
        headers: { ...cabeceras, 'Content-Type': 'application/json' },
        body: JSON.stringify(resultado),
      }).catch(() => {});
    },
  };
}

async function procesarTrabajo(cliente, trabajo, opciones = {}) {
  const motivo = validarDestino(trabajo.ip, trabajo.puerto, opciones);
  if (motivo) {
    log(`✗ Rechazado (${trabajo.descripcion || 'ticket'}): ${motivo}`);
    await cliente.reportar(trabajo.id, { ok: false, error: motivo });
    return false;
  }
  try {
    await (opciones.enviar || enviarAImpresora)(trabajo.ip, trabajo.puerto, Buffer.from(trabajo.datos, 'base64'));
    log(`✓ Impreso (${trabajo.descripcion || 'ticket'}) en ${trabajo.ip}:${trabajo.puerto}`);
    await cliente.reportar(trabajo.id, { ok: true });
    return true;
  } catch (err) {
    log(`✗ Error al imprimir en ${trabajo.ip}:${trabajo.puerto}: ${err.message}`);
    await cliente.reportar(trabajo.id, { ok: false, error: err.message });
    return false;
  }
}

async function iniciar(argv = process.argv.slice(2)) {
  if (argv.includes('--version')) { console.log(VERSION); return; }
  if (argv.includes('--quitar-inicio')) {
    if (activarInicioWindows(false)) log('El agente ya no arrancará solo con Windows.');
    return;
  }
  const args = leerArgs(argv.filter((a) => a !== '--inicio-windows'));
  let config = {};
  try { config = JSON.parse(fs.readFileSync(ARCHIVO_CONFIG, 'utf8')); } catch { /* primera vez */ }
  if (args.clave) config.clave = args.clave.trim();
  if (args.servidor) config.servidor = args.servidor.trim();
  if (args.permitir) config.permitir = args.permitir.split(',').map((x) => x.trim()).filter(Boolean);
  if (args.puertos) config.puertos = args.puertos;
  config.servidor = config.servidor || SERVIDOR_POR_DEFECTO;

  let claveNuevaInteractiva = false;
  if ((!config.clave || !/^aimp\./.test(config.clave)) && process.stdin.isTTY) {
    console.log('AELA — Agente de impresión ' + VERSION);
    console.log('Genere la clave en AELA → Configuración del sistema → Impresión → Agente de impresión.');
    for (let i = 0; i < 3 && !config.clave; i += 1) {
      const clave = extraerClave(await preguntar('Pegue aquí la clave (empieza con aimp.) y presione Enter: '));
      if (clave) { config.clave = clave; claveNuevaInteractiva = true; } else console.log('Eso no parece una clave del agente.');
    }
  }
  if (!config.clave || !/^aimp\./.test(config.clave)) {
    console.log('Falta la clave del agente. Genérela en AELA → Configuración → Impresión → Agente de impresión y');
    console.log(ES_EXE ? '  abra de nuevo este programa para pegarla.' : '  ejecute: node aela-agente-impresion.cjs --clave aimp.XXXX');
    process.exitCode = 1;
    await pausaSiEsExe();
    return;
  }
  if (typeof globalThis.fetch !== 'function') {
    console.log('Este agente necesita Node.js 18 o superior. Descárguelo de https://nodejs.org');
    process.exitCode = 1;
    return;
  }
  if (args.clave || args.servidor || args.permitir || args.puertos || claveNuevaInteractiva) {
    fs.writeFileSync(ARCHIVO_CONFIG, JSON.stringify(config, null, 2));
  }
  if (process.platform === 'win32') {
    let activar = argv.includes('--inicio-windows');
    if (!activar && claveNuevaInteractiva) {
      activar = !/^n/i.test(await preguntar('¿Arrancar el agente solo cada vez que se encienda este computador? (S/n): '));
    }
    if (activar && activarInicioWindows(true)) log('✓ El agente arrancará solo con Windows (se quita con --quitar-inicio).');
  }

  const opciones = { permitidas: config.permitir || [], puertos: rangoPuertos(config.puertos) };
  const cliente = crearCliente(config);
  log(`AELA Agente de impresión ${VERSION} — servidor ${config.servidor}. Deje esta ventana abierta.`);

  let espera = 2000;
  let avisoConexion = false;
  let conectadoUnaVez = false;
  for (;;) {
    try {
      const trabajos = await cliente.pedirTrabajos();
      if (!conectadoUnaVez) { log('✓ Conectado con AELA. Esperando tickets…'); conectadoUnaVez = true; }
      if (avisoConexion) { log('Conexión recuperada.'); avisoConexion = false; }
      espera = 2000;
      for (const t of trabajos) await procesarTrabajo(cliente, t, opciones);
    } catch (err) {
      if (err.fatal) {
        log(`✗ ${err.message}`);
        log(ES_EXE
          ? 'El agente se detuvo. Genere una clave nueva en AELA, borre aela-agente-config.json y abra de nuevo el programa.'
          : 'El agente se detuvo. Genere una clave nueva en AELA y vuelva a ejecutarlo con --clave.');
        process.exitCode = 1;
        await pausaSiEsExe();
        return;
      }
      if (!avisoConexion) { log(`Sin conexión con AELA (${err.message}). Reintentando…`); avisoConexion = true; }
      await new Promise((r) => setTimeout(r, espera));
      espera = Math.min(espera * 2, 60000);
    }
  }
}

if (require.main === module) iniciar();

module.exports = {
  validarDestino, esIpPrivada, rangoPuertos, enviarAImpresora, crearCliente, procesarTrabajo,
  extraerClave, archivoInicioWindows, VERSION,
};
