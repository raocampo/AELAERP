// Formulario "Solicita tu demo" de la página web: POST /api/contacto.
// El envío de correo está simulado: no sale ningún correo real.
process.env.CONTACTO_SECRETO = 'secreto-de-prueba';
const test = require('node:test');
const assert = require('node:assert/strict');
const email = require('../utils/email');
const app = require('../app');
const ruta = require('../routes/contactoPublico');

const enviados = [];
let fallarEnvio = false;
const original = email.enviarConFallback;
email.enviarConFallback = async (opciones) => {
  if (fallarEnvio) throw new Error('SMTP caído (simulado)');
  enviados.push(opciones);
  return { id: 'simulado' };
};
test.after(() => { email.enviarConFallback = original; });

async function enviar(cuerpo, ip = '10.0.0.1') {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}/api/contacto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
      body: JSON.stringify(cuerpo),
    });
    return { status: r.status, body: await r.json() };
  } finally {
    await new Promise((res) => server.close(res));
  }
}

const valido = {
  nombre: 'Ana Prueba',
  empresa: 'Comercial Prueba',
  email: 'Ana@Ejemplo.com',
  telefono: '+593 99 000 0000',
  plan: 'Negocio ($55/mes)',
  mensaje: 'Tenemos 2 cajas & 5 empleados.\nQueremos <b>POS</b>.',
};

test.beforeEach(() => { enviados.length = 0; fallarEnvio = false; ruta._interno.reiniciarLimites(); });

test('solicitud válida: correo a ventas con Responder a = visitante', async () => {
  const r = await enviar(valido);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(enviados.length, 2); // ventas + acuse al visitante
  const c = enviados[0];
  assert.equal(c.to, process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com');
  assert.equal(c.replyTo, 'ana@ejemplo.com');
  assert.match(c.subject, /Solicitud de demo: Ana Prueba \(Comercial Prueba\)/);
  assert.match(c.text, /Plan de interés: Negocio \(\$55\/mes\)/);
  assert.match(c.text, /Tenemos 2 cajas & 5 empleados\.\nQueremos <b>POS<\/b>\./);
  // En el HTML todo va escapado
  assert.ok(c.html.includes('&lt;b&gt;POS&lt;/b&gt;'));
  assert.ok(c.html.includes('2 cajas &amp; 5'));
  assert.ok(!c.html.includes('<b>POS</b>'));
});

test('faltan datos o son inválidos: 400 y no envía', async () => {
  for (const [cuerpo, error] of [
    [{ ...valido, nombre: ' ' }, /nombre/],
    [{ ...valido, email: 'no-es-correo' }, /correo/],
    [{ ...valido, email: 'a@b.com, c@d.com' }, /correo/],
    [{ ...valido, telefono: 'llámame' }, /teléfono/],
  ]) {
    const r = await enviar(cuerpo);
    assert.equal(r.status, 400);
    assert.match(r.body.error, error);
  }
  assert.equal(enviados.length, 0);
});

test('no se pueden inyectar cabeceras: el asunto queda en una sola línea', async () => {
  const r = await enviar({ ...valido, nombre: 'Ana\r\nBcc: victima@x.com', empresa: 'X\nY' });
  assert.equal(r.status, 200);
  assert.ok(!/[\r\n]/.test(enviados[0].subject));
  assert.match(enviados[0].subject, /Ana Bcc: victima@x\.com \(X Y\)/);
});

test('campo trampa lleno (robot): responde OK pero no envía', async () => {
  const r = await enviar({ ...valido, sitio_web: 'http://spam.example' });
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(enviados.length, 0);
});

test('límite por IP: la sexta solicitud en 10 min da 429; otra IP sigue pudiendo', async () => {
  for (let i = 0; i < 5; i++) assert.equal((await enviar(valido, '10.0.0.7')).status, 200);
  const sexta = await enviar(valido, '10.0.0.7');
  assert.equal(sexta.status, 429);
  assert.equal((await enviar(valido, '10.0.0.8')).status, 200);
  // 6 a ventas + 1 solo acuse (mismo correo: uno cada 24 h)
  assert.equal(enviados.filter((c) => c.to !== 'ana@ejemplo.com').length, 6);
  assert.equal(enviados.filter((c) => c.to === 'ana@ejemplo.com').length, 1);
});

test('si el correo falla: 502 con mensaje para escribir por WhatsApp', async () => {
  fallarEnvio = true;
  const r = await enviar(valido);
  assert.equal(r.status, 502);
  assert.match(r.body.error, /WhatsApp/);
});

test('textos largos se recortan', () => {
  const { datos } = ruta._interno.validarSolicitud({ ...valido, mensaje: 'x'.repeat(5000), nombre: 'n'.repeat(500) });
  assert.equal(datos.mensaje.length, 2000);
  assert.equal(datos.nombre.length, 120);
});

test('acuse al visitante: texto fijo, sin repetir mensaje ni empresa', async () => {
  await enviar({ ...valido, nombre: 'aNA<script> Prueba', empresa: 'Spam http://malo.example', mensaje: 'Compra en http://malo.example' });
  const acuse = enviados.find((c) => c.to === 'ana@ejemplo.com');
  assert.ok(acuse, 'debe enviarse el acuse');
  assert.equal(acuse.replyTo, process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com');
  assert.match(acuse.subject, /Recibimos su solicitud/);
  assert.match(acuse.text, /^Hola Anascript,/);
  assert.ok(acuse.text.includes('AELA ERP para el Plan Negocio ($55/mes).'));
  for (const t of [acuse.text, acuse.html, acuse.subject]) {
    assert.ok(!t.includes('malo.example'));
    assert.ok(!t.includes('<script'));
  }
});

test('acuse: plan fuera de la lista no se menciona; nombre sin letras queda solo "Hola,"', () => {
  const a = ruta._interno.armarAcuse({ nombre: '12345', email: 'x@y.com', plan: 'Visita http://malo.example' });
  assert.match(a.texto, /^Hola,/);
  assert.ok(!a.texto.includes('malo.example'));
  assert.ok(!a.texto.includes('Plan'));
});

test('acuse: uno por correo cada 24 h y se puede desactivar con CONTACTO_ACUSE=0', async () => {
  await enviar(valido, '10.0.1.1');
  await enviar(valido, '10.0.1.2');
  assert.equal(enviados.filter((c) => c.to === 'ana@ejemplo.com').length, 1);
  ruta._interno.reiniciarLimites(); enviados.length = 0;
  process.env.CONTACTO_ACUSE = '0';
  try {
    await enviar(valido);
    assert.equal(enviados.length, 1);
    assert.notEqual(enviados[0].to, 'ana@ejemplo.com');
  } finally { delete process.env.CONTACTO_ACUSE; }
});

test('si falla el acuse, la solicitud igual responde OK y se avisa a ventas', async () => {
  const anterior = email.enviarConFallback;
  let n = 0;
  email.enviarConFallback = async (o) => { if (++n === 2) throw new Error('acuse caído (simulado)'); enviados.push(o); };
  try {
    const r = await enviar(valido);
    assert.equal(r.status, 200);
    assert.equal(enviados.length, 2); // solicitud + aviso de acuse fallido
    assert.match(enviados[1].subject, /No se pudo enviar el acuse a ana@ejemplo.com/);
    assert.match(enviados[1].text, /acuse caído/);
  } finally { email.enviarConFallback = anterior; }
});

test('correo a ventas trae respuesta sugerida y enlace con la plantilla prellenada', async () => {
  await enviar(valido);
  const c = enviados[0];
  assert.match(c.text, /Respuesta sugerida/);
  assert.ok(c.text.includes('Hola Ana,\n\nGracias por su interés en AELA ERP y en el Plan Negocio ($55/mes).'));
  assert.match(c.text, /punto de venta y llevar su inventario/);
  assert.ok(c.html.includes('abrir la plantilla en su programa'));
  const { mailto } = ruta._interno.armarRespuestaSugerida({ nombre: 'Ana Prueba', email: 'ana@ejemplo.com', plan: 'Negocio ($55/mes)' });
  const u = new URL(mailto);
  assert.equal(u.protocol, 'mailto:');
  assert.equal(decodeURIComponent(u.pathname), 'ana@ejemplo.com');
  assert.equal(u.searchParams.get('subject'), 'Su demostración de AELA ERP');
  assert.match(u.searchParams.get('body'), /^Hola Ana,/);
});

// ── Responder desde la página de AELA (enlace firmado) ─────────────────
async function pedir(ruta, opciones = {}) {
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}/api/contacto${ruta}`, opciones);
    return { status: r.status, html: await r.text() };
  } finally {
    await new Promise((res) => server.close(res));
  }
}
const postResponder = (campos, ip = '10.0.9.9') => pedir('/responder', {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': ip },
  body: new URLSearchParams(campos).toString(),
});
const tokenDe = (c) => decodeURIComponent(/responder\?t=([^"\s&]+)/.exec(c.text)[1]);

test('correo a ventas: botón «Revisar y enviar respuesta» con enlace firmado y aviso del acuse', async () => {
  await enviar(valido);
  const c = enviados[0];
  assert.ok(c.html.includes('Revisar y enviar respuesta'));
  assert.match(c.text, /\/contacto\/responder\?t=/);
  assert.match(c.text, /acuse de recibo automático/);
  const v = ruta._interno.verificarRespuesta(tokenDe(c));
  assert.deepEqual(v.datos, { nombre: 'Ana Prueba', email: 'ana@ejemplo.com', plan: 'Negocio ($55/mes)' });
});

test('responder: la página muestra el texto sugerido; el POST lo envía una sola vez con copia a ventas', async () => {
  await enviar(valido);
  const t = tokenDe(enviados[0]);
  enviados.length = 0;
  const g = await pedir(`/responder?t=${encodeURIComponent(t)}`);
  assert.equal(g.status, 200);
  assert.ok(g.html.includes('ana@ejemplo.com'));
  assert.ok(g.html.includes('Gracias por su interés'));
  assert.equal(enviados.length, 0); // abrir el enlace no envía nada
  const p = await postResponder({ t, asunto: 'Su demo', texto: 'Hola Ana,\nle escribo <b>hoy</b>: https://aelaerp.corpsimtelec.com' });
  assert.equal(p.status, 200);
  assert.match(p.html, /Respuesta enviada/);
  assert.equal(enviados.length, 1);
  const r = enviados[0];
  assert.equal(r.to, 'ana@ejemplo.com');
  assert.equal(r.bcc, process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com');
  assert.equal(r.subject, 'Su demo');
  assert.ok(r.html.includes('&lt;b&gt;hoy&lt;/b&gt;'));
  assert.ok(r.html.includes('<a href="https://aelaerp.corpsimtelec.com"'));
  const otra = await postResponder({ t, asunto: 'x', texto: 'Segundo intento de envío' });
  assert.match(otra.html, /ya se envió/);
  assert.equal(enviados.length, 1);
  const g2 = await pedir(`/responder?t=${encodeURIComponent(t)}`);
  assert.match(g2.html, /ya se envió/);
});

test('responder: enlace alterado o vencido no envía nada', async () => {
  const t = ruta._interno.firmarRespuesta({ nombre: 'Ana', email: 'ana@ejemplo.com', plan: '' });
  const [cuerpo, firma] = t.split('.');
  const cambiado = Buffer.from(JSON.stringify({ n: 'X', e: 'otro@malo.com', p: '', x: Date.now() + 1e6 })).toString('base64url');
  const p = await postResponder({ t: `${cambiado}.${firma}`, asunto: 'x', texto: 'Mensaje de prueba largo' });
  assert.equal(p.status, 400);
  assert.equal(enviados.length, 0);
  assert.ok(ruta._interno.verificarRespuesta(`${cuerpo}.${firma}`).datos);
  const vencido = ruta._interno.firmarRespuesta({ nombre: 'Ana', email: 'ana@ejemplo.com' }, Date.now() - 8 * 24 * 3600 * 1000);
  assert.match(ruta._interno.verificarRespuesta(vencido).error, /venció/);
  const g = await pedir('/responder?t=basura');
  assert.equal(g.status, 400);
});

test('responder: en producción el formulario del propio servidor pasa CORS', async () => {
  const t = ruta._interno.firmarRespuesta({ nombre: 'Ana', email: 'ana@ejemplo.com', plan: '' });
  const anterior = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const p = await pedir('/responder', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: 'https://aelaerp-production.up.railway.app', 'X-Forwarded-For': '10.0.9.8' },
      body: new URLSearchParams({ t, asunto: 'Demo', texto: 'Hola Ana, le escribo para coordinar.' }).toString(),
    });
    assert.equal(p.status, 200);
    assert.match(p.html, /Respuesta enviada/);
  } finally { process.env.NODE_ENV = anterior; }
});

test('firma electrónica: asunto, acuse y respuesta sugerida propios (sin precios)', async () => {
  await enviar({ ...valido, plan: 'Firma electrónica', mensaje: 'Necesito firma para mi RUC' });
  const [ventas, acuse] = enviados;
  assert.match(ventas.subject, /Solicitud de firma electrónica: Ana Prueba/);
  assert.match(ventas.html, /Nueva solicitud de firma electrónica/);
  assert.match(ventas.text, /persona natural o para una empresa/);
  assert.doesNotMatch(ventas.text, /demostración de 30 minutos/);
  assert.doesNotMatch(ventas.text, /USD|\$\d/);
  assert.equal(acuse.subject, 'Recibimos su solicitud de firma electrónica — AELA ERP');
  assert.match(acuse.text, /con los requisitos y el valor/);
  assert.doesNotMatch(acuse.text, /demostración/);
  const s = ruta._interno.armarRespuestaSugerida({ nombre: 'Ana', email: 'a@b.com', plan: 'Firma electrónica' });
  assert.equal(s.asunto, 'Su firma electrónica — AELA ERP');
});

test('firma electrónica: va al buzón de ventas de firmas (solicitud, acuse y respuesta)', async () => {
  const buzon = process.env.CONTACTO_FIRMA || 'ventas.firmaelectronica@corpsimtelec.com';
  await enviar({ ...valido, plan: 'Firma electrónica', mensaje: 'Necesito firma para mi RUC' });
  const [ventas, acuse] = enviados;
  assert.equal(ventas.to, buzon);
  assert.equal(acuse.replyTo, buzon);
  enviados.length = 0;
  const p = await postResponder({ t: tokenDe(ventas), asunto: 'Su firma', texto: 'Hola Ana, estos son los requisitos.' }, '10.0.9.7');
  assert.equal(p.status, 200);
  assert.equal(enviados[0].bcc, buzon);
  assert.equal(enviados[0].replyTo, buzon);
  // Las demás solicitudes siguen yendo a ventas.
  enviados.length = 0;
  ruta._interno.reiniciarLimites();
  await enviar({ ...valido, email: 'otra@ejemplo.com' }, '10.0.0.2');
  assert.equal(enviados[0].to, process.env.CONTACTO_DESTINO || 'ventas@corpsimtelec.com');
});
