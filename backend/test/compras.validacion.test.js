const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const prisma = require('../config/prisma');
const compras = require('../routes/compras');
const { validarTextosCompra } = require('../utils/validacionCompra');

const registrar = compras.stack.find(({ route }) => route?.path === '/' && route.methods.post).route.stack.at(-1).handle;
const base = {
  tipoIdentificacionProveedor: '04', identificacionProveedor: '1790016919001',
  razonSocialProveedor: 'PROVEEDOR TEST', tipoComprobante: 'NOTA_VENTA',
  numeroFactura: '001-001-123', numeroAutorizacion: '1234567890',
  detalles: [{ descripcion: 'Servicio', cantidad: 1, precioUnitario: 50 }],
};
const respuesta = () => ({
  statusCode: 200,
  status(code) { this.statusCode = code; return this; },
  json(body) { this.body = body; return this; },
});
const solicitar = (body, db, res) => prisma.runWithClient(db, () => registrar({
  body, empresa: { id: 1 }, usuario: { id: 1 }, headers: {},
}, res));

// Se contrastan los límites con el esquema real para detectar si una futura
// migración y la validación divergen. Incluye Unicode: PostgreSQL cuenta
// caracteres, no las unidades UTF-16 de String.length.
const esquema = fs.readFileSync(path.join(__dirname, '../prisma/schema.prisma'), 'utf8');
const modelo = esquema.match(/model facturas_compra \{([\s\S]*?)\n\}/)[1];
const campos = [...modelo.matchAll(/^\s*(\w+)\s+String\??.*@db\.VarChar\((\d+)\)/gm)]
  .filter(([_, campo]) => !['tipoComprobante', 'motivoAnulacion'].includes(campo));

for (const [, campo, longitud] of campos) {
  test(`rechaza ${campo} demasiado largo antes de cualquier escritura`, async () => {
    const max = Number(longitud);
    assert.equal(validarTextosCompra({ [campo]: 'ñ'.repeat(max) }), null);
    assert.equal(validarTextosCompra({ [campo]: '😀'.repeat(max) }), null);
    const res = respuesta();
    let transacciones = 0;
    await solicitar({ ...base, tipoComprobante: 'IMPORTACION', [campo]: 'x'.repeat(max + 1) }, {
      $transaction: async () => { transacciones++; throw new Error('No debe abrir la transacción'); },
    }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.body.campo, campo);
    assert.match(res.body.mensaje, new RegExp(`hasta ${max} caracteres`));
    assert.equal(transacciones, 0);
  });
}

test('registra notas de venta de $50 conservando su numeración y autorización física', async () => {
  let guardada;
  const db = {
    proveedores: { findFirst: async () => null, create: async () => ({ id: 1 }) },
    empresas: { findUnique: async () => null },
    productos_servicios: { findFirst: async () => null },
    codigos_compra_alternos: { findFirst: async () => null },
    items_compra_pendientes: { create: async () => ({}) },
    facturas_compra: {
      create: async ({ data }) => (guardada = { id: 1, ...data }),
      update: async () => guardada,
      findUnique: async () => guardada,
    },
    auditoria: { create: async () => ({}) },
    asientos_contables: { findFirst: async () => ({ id: 1 }) },
    $transaction: async (fn) => fn(db),
  };
  for (const numero of ['001-001-123', '001-001-000000123']) {
    const res = respuesta();
    await solicitar({ ...base, numeroFactura: numero }, db, res);
    assert.equal(res.statusCode, 201, JSON.stringify(res.body));
    assert.equal(guardada.tipoComprobante, 'NOTA_VENTA');
    assert.equal(guardada.numeroFactura, numero);
    assert.equal(guardada.numeroAutorizacion, '1234567890');
    assert.equal(guardada.claveAcceso, null);
    assert.equal(guardada.importeTotal, 50);
  }
});

test('los comprobantes duplicados siguen devolviendo 409', async () => {
  const res = respuesta();
  await solicitar(base, {
    $transaction: async () => { throw Object.assign(new Error('Duplicado'), { code: 'P2002' }); },
  }, res);
  assert.equal(res.statusCode, 409);
  assert.match(res.body.mensaje, /Ya existe una compra/);
});

test('P2000 de un esquema desactualizado devuelve un mensaje legible sin detalles de Prisma', async () => {
  for (const columna of ['(not available)', 'numeroFactura', 'columnaPrivada']) {
    const res = respuesta();
    await solicitar(base, {
      $transaction: async () => {
        throw Object.assign(new Error('Invalid prisma.facturas_compra.create() invocation: INTERNAL'), {
          code: 'P2000', meta: { column_name: columna },
        });
      },
    }, res);
    assert.equal(res.statusCode, 400);
    assert.doesNotMatch(res.body.mensaje, /prisma|INTERNAL|columnaPrivada/);
    assert.match(res.body.mensaje, columna === 'numeroFactura' ? /17 caracteres/ : /esquema de la empresa/);
  }
});
