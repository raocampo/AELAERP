// Avisos automáticos al cliente del taller: Web Push y correo (2026-12-20).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const webpush = require('web-push');

process.env.DB_ENCRYPT_KEY = process.env.DB_ENCRYPT_KEY || 'a'.repeat(64);
const avisos = require('../utils/avisosCliente');

// Suscripción con claves válidas, como las genera un celular.
function suscripcionReal(endpoint = 'https://fcm.googleapis.com/fcm/send/abc123def456') {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
  };
}

function bd({ opciones = {}, email = 'cliente@x.ec', subs = [] } = {}) {
  const tablas = { subs: subs.map((s, i) => ({ id: i + 1, fallos: 0, ...s })), claves: [] };
  return {
    tablas,
    configuracion_sistema: { findFirst: async () => ({ equiposOpciones: opciones }) },
    clientes: { findFirst: async () => ({ razonSocial: 'MARIA LOPEZ', email }) },
    equipos: { findFirst: async () => ({ marca: 'Samsung', modelo: 'A54' }) },
    empresas: { findFirst: async () => ({ nombreComercial: 'Taller X' }) },
    claves_push: {
      findFirst: async () => tablas.claves[0] || null,
      create: async ({ data }) => { const f = { id: tablas.claves.length + 1, ...data }; tablas.claves.push(f); return f; },
    },
    ordenes_avisos_suscripciones: {
      findMany: async () => tablas.subs,
      update: async ({ where, data }) => {
        const f = tablas.subs.find((x) => x.id === where.id);
        if (data.fallos?.increment) f.fallos += data.fallos.increment; else Object.assign(f, data);
        return f;
      },
      delete: async ({ where }) => { tablas.subs = tablas.subs.filter((x) => x.id !== where.id); },
    },
  };
}

const orden = { id: 7, numero: 12, empresaId: 1, clienteId: 3, equipoId: 4, codigoConsulta: 'SJSYGQ9DGE' };

test('claves VAPID: se crean una vez por base y la privada queda cifrada', async () => {
  const db = bd();
  const a = await avisos.clavesVapid(db);
  const b = await avisos.clavesVapid(db);
  assert.equal(a.publica, b.publica);
  assert.equal(db.tablas.claves.length, 1);
  assert.notEqual(db.tablas.claves[0].privada, a.privada, 'no se guarda en claro');
});

test('el contenido del aviso se cifra con las claves del celular (Web Push real)', async () => {
  const db = bd();
  const claves = await avisos.clavesVapid(db);
  const det = webpush.generateRequestDetails(suscripcionReal(), JSON.stringify({ titulo: 'x' }), {
    vapidDetails: { subject: 'mailto:a@b.ec', publicKey: claves.publica, privateKey: claves.privada },
  });
  assert.equal(det.method, 'POST');
  assert.match(det.headers.Authorization, /^vapid t=/);
  assert.ok(det.body.length > 0);
});

test('valida la suscripción que manda el navegador', () => {
  assert.ok(avisos.validarSuscripcion(suscripcionReal()));
  assert.equal(avisos.validarSuscripcion({ endpoint: 'http://inseguro', keys: { p256dh: 'x', auth: 'y' } }), null);
  assert.equal(avisos.validarSuscripcion(null), null);
});

test('al pasar a LISTO: push a cada celular, borra el que ya no existe y envía correo', async () => {
  const enviados = [];
  const correos = [];
  avisos._interno.setWebPush({
    sendNotification: async (sub, carga) => {
      if (sub.endpoint.includes('vencido')) { const e = new Error('gone'); e.statusCode = 410; throw e; }
      enviados.push(JSON.parse(carga));
    },
  });
  avisos._interno.setEnviarCorreo(async (m) => { correos.push(m); });
  const s1 = suscripcionReal('https://fcm.googleapis.com/fcm/send/activo123456');
  const s2 = suscripcionReal('https://fcm.googleapis.com/fcm/send/vencido12345');
  const db = bd({ subs: [
    { endpoint: s1.endpoint, p256dh: s1.keys.p256dh, auth: s1.keys.auth, url: '/estado-orden/SJSYGQ9DGE' },
    { endpoint: s2.endpoint, p256dh: s2.keys.p256dh, auth: s2.keys.auth },
  ] });
  process.env.FRONTEND_URL = 'https://aela.ejemplo.ec';
  const r = await avisos.avisarCliente(db, { orden, estado: 'LISTO', totalOrden: 29.22 });
  assert.deepEqual(r, { push: 1, correo: 1 });
  assert.match(enviados[0].titulo, /Taller X: ¡Su equipo está listo! — orden N.° 12/);
  assert.match(enviados[0].texto, /Samsung A54.*\$29\.22/);
  assert.equal(enviados[0].url, '/estado-orden/SJSYGQ9DGE');
  assert.equal(db.tablas.subs.length, 1, 'el celular que canceló se borra');
  assert.equal(correos[0].to, 'cliente@x.ec');
  assert.match(correos[0].text, /https:\/\/aela\.ejemplo\.ec\/estado-orden\/SJSYGQ9DGE/);
  avisos._interno.setWebPush(null);
  avisos._interno.setEnviarCorreo(null);
});

test('sin aviso para otros estados, con la opción apagada o sin correo ni celulares', async () => {
  const correos = [];
  avisos._interno.setEnviarCorreo(async (m) => { correos.push(m); });
  assert.deepEqual(await avisos.avisarCliente(bd(), { orden, estado: 'EN_REPARACION' }), { push: 0, correo: 0 });
  assert.deepEqual(await avisos.avisarCliente(bd({ opciones: { avisosClienteAutomaticos: false } }), { orden, estado: 'LISTO' }), { push: 0, correo: 0 });
  assert.deepEqual(await avisos.avisarCliente(bd({ email: null }), { orden, estado: 'LISTO' }), { push: 0, correo: 0 });
  assert.equal(correos.length, 0);
  assert.equal(avisos.urlOrden('ABC', { slug: 'mi-taller', base: 'https://x.ec/' }), 'https://x.ec/estado-orden/mi-taller/ABC');
  avisos._interno.setEnviarCorreo(null);
});
