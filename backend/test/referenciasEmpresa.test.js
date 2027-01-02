const test = require('node:test');
const assert = require('node:assert/strict');
const ref = require('../utils/referenciasEmpresa');
const { Prisma } = require('@prisma/client');

test.afterEach(() => { delete process.env.REFERENCIAS_EMPRESA; ref._interno.reiniciar(); });

const peticion = (body, extra = {}) => ({ method: 'POST', originalUrl: '/api/x/5', body, empresa: { id: 1 }, usuario: { id: 3 }, ...extra });
const respuesta = () => ({ codigo: null, status(c) { this.codigo = c; return this; }, json(j) { this.cuerpo = j; return this; } });
// Base mínima: en cada modelo solo el id 9 es de otra empresa.
const db = new Proxy({}, { get: () => ({ findMany: async ({ where }) => where.id.in.filter((id) => id === 9).map((id) => ({ id })) }) });

test('cada campo apunta a un modelo que guarda empresa', () => {
  const conEmpresa = new Set(Prisma.dmmf.datamodel.models.filter((m) => m.fields.some((f) => f.name === 'empresaId')).map((m) => m.name));
  for (const [campo, modelo] of Object.entries(ref.CAMPOS)) assert.ok(conEmpresa.has(modelo), `${campo} → ${modelo}`);
});

test('lee ids sueltos, en listas y en líneas; ignora lo que no es un id', () => {
  const r = ref._interno.recolectar({ clienteId: '4', compraIds: [1, 'x', 2], detalles: [{ productoId: 7 }], bancoId: '', usuarioId: 8, facturaId: -1 });
  assert.deepEqual(Object.fromEntries([...r].map(([k, v]) => [k, [...v]])), { clienteId: [4], compraIds: [1, 2], productoId: [7] });
});

test('por defecto avisa y deja pasar', async () => {
  const res = respuesta();
  assert.equal(await ref.revisarReferencias(peticion({ clienteId: 9 }), res, db), true);
  assert.equal(res.codigo, null);
  const [aviso] = ref.resumen();
  assert.deepEqual([aviso.campo, aviso.ids, aviso.empresaId, aviso.bloqueado], ['clienteId', [9], 1, false]);
});

test('con bloqueo responde «No encontrado»; apagado no hace nada', async () => {
  process.env.REFERENCIAS_EMPRESA = 'bloqueo';
  const res = respuesta();
  assert.equal(await ref.revisarReferencias(peticion({ detalles: [{ productoId: 9 }] }), res, db), false);
  assert.equal(res.codigo, 404);
  assert.equal(await ref.revisarReferencias(peticion({ clienteId: 4 }), respuesta(), db), true);
  process.env.REFERENCIAS_EMPRESA = 'off';
  ref._interno.reiniciar();
  assert.equal(await ref.revisarReferencias(peticion({ clienteId: 9 }), respuesta(), db), true);
  assert.equal(ref.resumen().length, 0);
});

test('las consultas no se revisan y un fallo de la comprobación no corta la petición', async () => {
  process.env.REFERENCIAS_EMPRESA = 'bloqueo';
  assert.equal(await ref.revisarReferencias(peticion({ clienteId: 9 }, { method: 'GET' }), respuesta(), db), true);
  const rota = new Proxy({}, { get: () => ({ findMany: async () => { throw new Error('sin base'); } }) });
  assert.equal(await ref.revisarReferencias(peticion({ clienteId: 9 }), respuesta(), rota), true);
});
