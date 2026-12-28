const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const multer = require('multer');
const { PrismaClient } = require('@prisma/client');
const prisma = require('../config/prisma');
const conContextoSubida = require('../utils/subidaConContexto');

test('multipart conserva el cliente de cada empresa con archivos de 4 MB y PostgreSQL', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const clientes = [];
  for (const schema of ['subida_ci_a', 'subida_ci_b']) {
    await prisma.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    const url = new URL(process.env.DATABASE_URL);
    url.searchParams.set('schema', schema);
    const cliente = new PrismaClient({ datasources: { db: { url: url.toString() } } });
    clientes.push(cliente);
    await cliente.$executeRawUnsafe('CREATE TABLE prueba_contexto (marca text NOT NULL)');
    await cliente.$executeRaw`INSERT INTO prueba_contexto VALUES (${schema})`;
  }
  t.after(async () => { await Promise.all(clientes.map(c => c.$disconnect())); await prisma.$disconnect(); });
  const app = express();
  app.use((req, res, next) => prisma.runWithClient(clientes[Number(req.headers['x-empresa'])], next));
  const parser = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
  app.post('/archivo', conContextoSubida(parser.single('archivo')), async (req, res, next) => {
    try {
      assert.equal(prisma.getActiveClient(), clientes[Number(req.headers['x-empresa'])]);
      const [fila] = await prisma.$queryRaw`SELECT marca FROM prueba_contexto`;
      res.json({ marca: fila.marca, bytes: req.file.size });
    } catch (error) { next(error); }
  });
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await Promise.all(clientes.map(async (_, i) => {
    const form = new FormData();
    form.append('archivo', new Blob([Buffer.alloc(4 * 1024 * 1024, 65 + i)]), 'carga.bin');
    const r = await fetch(`http://127.0.0.1:${server.address().port}/archivo`, { method: 'POST', body: form, headers: { 'X-Empresa': String(i) } });
    assert.equal(r.status, 200, r.status === 200 ? '' : await r.text());
    assert.deepEqual(await r.json(), { marca: `subida_ci_${i ? 'b' : 'a'}`, bytes: 4 * 1024 * 1024 });
  }));
});
