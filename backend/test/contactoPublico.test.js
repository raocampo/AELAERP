// Formulario "Solicita tu demo" de la página web: POST /api/contacto.
// El envío de correo está simulado: no sale ningún correo real.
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

test('solicitud válida: envía un solo correo a ventas con Responder a = visitante', async () => {
  const r = await enviar(valido);
  assert.equal(r.status, 200);
  assert.equal(r.body.ok, true);
  assert.equal(enviados.length, 1);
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
  assert.equal(enviados.length, 6);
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
