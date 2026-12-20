// Monitoreo de errores 500 (2026-12-20).
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const mon = require('../utils/monitorErrores');

test('normaliza ids y códigos en la ruta', () => {
  assert.equal(mon.normalizarRuta('/api/servicio-tecnico/ordenes/12/anticipos/3/anular?x=1'), '/api/servicio-tecnico/ordenes/:n/anticipos/:n/anular');
  assert.equal(mon.normalizarRuta('/api/consulta-orden/SJSYGQ9DGE'), '/api/consulta-orden/:codigo');
});

test('registra el 500 con el error de la ruta y avisa una sola vez por hora', async () => {
  mon._interno.reiniciar();
  const correos = [];
  mon._interno.setEnviarCorreo(async (c) => { correos.push(c); });
  const antes = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const app = express();
  app.use(mon.middlewareMonitor);
  app.get('/api/x/:id', async (req, res) => {
    try { throw new Error('Unknown field `createdAt`'); } catch (e) {
      console.error('GET /x:', e);
      res.status(500).json({ success: false });
    }
  });
  app.get('/api/ok', (req, res) => res.json({ ok: true }));
  const srv = app.listen(0);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const errorOriginal = console.error;
  console.error = () => {}; // silencio en la salida de la prueba (el monitor se parchea encima)
  try {
    await fetch(`${base}/api/x/1`);
    await fetch(`${base}/api/x/2`);
    await fetch(`${base}/api/ok`);
    await new Promise((r) => setTimeout(r, 50));
  } finally {
    srv.close();
    process.env.NODE_ENV = antes;
    console.error = errorOriginal;
  }
  assert.equal(mon._interno.registros.length, 2);
  const [r] = mon._interno.registros;
  assert.equal(r.ruta, '/api/x/:n');
  assert.match(r.mensaje, /createdAt/);
  assert.match(r.stack, /Error: Unknown field/);
  assert.equal(correos.length, 1, 'el mismo error no se repite en la misma hora');
  const g = mon.resumen();
  assert.equal(g.length, 1);
  assert.equal(g[0].veces, 2);
});
