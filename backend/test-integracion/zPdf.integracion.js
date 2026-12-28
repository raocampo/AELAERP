const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const express = require('express');
const { PrismaClient } = require('@prisma/client');
const prisma = require('../config/prisma');
const sri = require('../utils/sri');
const facturas = require('../routes/facturas');

test('dos bases con el mismo id entregan PDFs independientes en paralelo', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const clientes = [];
  for (const schema of ['pdf_ci_a', 'pdf_ci_b']) {
    await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    // Copia solo un comprobante de las pruebas anteriores: sin conexiones externas.
    await prisma.$executeRawUnsafe(`CREATE TABLE "${schema}".facturas AS SELECT * FROM public.facturas LIMIT 1`);
    await prisma.$executeRawUnsafe(`UPDATE "${schema}".facturas SET id=1, "empresaId"=1, "razonSocialComprador"='${schema}'`);
    await prisma.$executeRawUnsafe(`CREATE TABLE "${schema}".configuracion_sri AS SELECT * FROM public.configuracion_sri LIMIT 1`);
    await prisma.$executeRawUnsafe(`UPDATE "${schema}".configuracion_sri SET "empresaId"=1, activo=true`);
    const url = new URL(process.env.DATABASE_URL); url.searchParams.set('schema', schema);
    clientes.push(new PrismaClient({ datasources: { db: { url: url.toString() } } }));
  }
  const original = sri.generarRIDEFactura;
  const archivos = [];
  let liberar;
  const ambas = new Promise(resolve => { liberar = resolve; });
  // Render controlado para hacer coincidir las dos escrituras; las consultas son reales.
  sri.generarRIDEFactura = async (factura, _config, archivo) => {
    archivos.push(archivo);
    await fs.writeFile(archivo, `%PDF-1.4\n${factura.razonSocialComprador}`);
    if (archivos.length === 2) liberar();
    await ambas;
  };
  t.after(async () => { sri.generarRIDEFactura = original; await Promise.all(clientes.map(c => c.$disconnect())); await prisma.$disconnect(); });
  const app = express();
  app.use((req, res, next) => { req.empresa = { id: 1 }; prisma.runWithClient(clientes[Number(req.headers['x-empresa'])], next); });
  const ruta = facturas.stack.find(layer => layer.route?.path === '/:id/pdf').route;
  app.get('/:id/pdf', ruta.stack.at(-1).handle);
  const server = app.listen(0);
  try {
    await Promise.all(clientes.map(async (_, i) => {
      const r = await fetch(`http://127.0.0.1:${server.address().port}/1/pdf`, { headers: { 'X-Empresa': String(i) } });
      assert.equal(r.status, 200);
      assert.equal(await r.text(), `%PDF-1.4\npdf_ci_${i ? 'b' : 'a'}`);
    }));
    assert.notEqual(archivos[0], archivos[1]);
  } finally { await new Promise(resolve => server.close(resolve)); }
  // La respuesta ya terminó; esperar a los callbacks de limpieza del sistema de archivos.
  for (const archivo of archivos) {
    for (let i=0; i<100; i++) {
      try { await fs.access(archivo); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    await assert.rejects(fs.access(archivo), { code: 'ENOENT' });
  }
});
