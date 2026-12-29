const test = require('node:test');
const assert = require('node:assert/strict');
const { camposCredito, datosCredito, fechaVencimiento } = require('../utils/credito');
const { desglosarEfectivoBanco } = require('../utils/pagosVenta');
const { requiereBanco, esEfectivo } = require('../utils/formasPago');
const { generarXMLFactura } = require('../utils/sri');
const {
  estadoVisible, numerosFaltantes, registrarChequeEmitido, liberarChequeDePago,
} = require('../utils/cheques');

const pago = { uid: 'CRE', formaPago: '20', total: 115, plazo: 30, unidadTiempo: 'dias' };
const venta = {
  pagos: [pago], identificacionComprador: '1103568240001', tipoIdentificacionComprador: '04',
  condiciones: 'Pago total al vencimiento.', fechaEmision: '2026-12-28',
};

test('crédito: imprime plazo, vencimiento y condiciones; el contado no agrega nada', () => {
  assert.deepEqual(camposCredito(venta), [
    { nombre: 'Forma de venta', valor: 'Crédito a 30 dias' },
    { nombre: 'Fecha de vencimiento', valor: '27/01/2027' },
    { nombre: 'Condiciones de crédito', valor: 'Pago total al vencimiento.' },
  ]);
  assert.deepEqual(camposCredito({ ...venta, pagos: [{ uid: '01', total: 115 }] }), []);
  assert.equal(fechaVencimiento('2027-01-31', 1, 'meses'), '2027-02-28');
});

test('crédito: rechaza consumidor final, pago mixto, plazo vacío y condiciones largas', () => {
  const falla = (cambios, patron) => assert.throws(() => camposCredito({ ...venta, ...cambios }), patron);
  falla({ identificacionComprador: '9999999999999', tipoIdentificacionComprador: '07' }, /Consumidor Final/);
  falla({ pagos: [pago, { uid: '01', total: 10 }] }, /única forma de pago/);
  falla({ pagos: [{ ...pago, plazo: 0 }] }, /plazo/);
  falla({ condiciones: 'x'.repeat(301) }, /300/);
});

test('crédito: no entra a caja ni a bancos y llega al XML como forma 20 con plazo', () => {
  assert.equal(esEfectivo(pago), false);
  assert.equal(requiereBanco(pago), false);
  assert.deepEqual(desglosarEfectivoBanco({ pagos: [pago] }), { efectivo: 0, banco: 0 });
  assert.equal(datosCredito({ pagos: [pago], fechaEmision: new Date('2026-12-28') }).vence, '2027-01-27');

  const { xml } = generarXMLFactura({
    claveAcceso: '1'.repeat(49), secuencial: '000000001', fechaEmision: new Date('2026-12-28T12:00:00Z'),
    tipoIdentificacionComprador: '04', identificacionComprador: venta.identificacionComprador,
    razonSocialComprador: 'CLIENTE DE PRUEBA', pagos: [pago], camposAdicionales: camposCredito(venta),
    detalles: [{ codigoPrincipal: 'A', descripcion: 'Producto', cantidad: 1, precioUnitario: 100, ivaPorcentaje: 15 }],
  }, { ruc: '1190000000001', razonSocial: 'EMPRESA', dirMatriz: 'Loja', establecimiento: '001', puntoEmision: '001', ambiente: 1 });
  assert.match(xml, /<formaPago>20<\/formaPago>[\s\S]*<plazo>30<\/plazo>/);
  assert.match(xml, /nombre="Condiciones de crédito">Pago total al vencimiento\./);
});

test('cheques: estado visible y números saltados', () => {
  const cheque = { estado: 'PENDIENTE', fecha: new Date('2026-12-01'), fechaVencimiento: new Date('2027-01-15') };
  assert.equal(estadoVisible(cheque, '2026-12-28'), 'POSFECHADO');
  assert.equal(estadoVisible(cheque, '2027-01-15'), 'EMITIDO');
  assert.equal(estadoVisible({ ...cheque, estado: 'COBRADO' }, '2026-12-28'), 'PAGADO');
  assert.deepEqual(numerosFaltantes(['000101', '000104', '000103']), ['000102']);
  assert.deepEqual(numerosFaltantes(['101', '5000']), []);
});

// Prisma mínimo para el registro desde pagos y comprobantes.
function crearTx(existente = null, propios = 0, otrosPagos = 0) {
  const cambios = [];
  return {
    cambios,
    bancos: { findFirst: async () => ({ id: 1 }) },
    movimientos_bancarios: { count: async () => propios },
    pagos_proveedor: { count: async () => otrosPagos },
    cheques: {
      findFirst: async () => existente,
      create: async ({ data }) => { cambios.push(['crear', data]); return { id: 9, ...data }; },
      update: async ({ data }) => { cambios.push(['actualizar', data]); return { ...existente, ...data }; },
    },
  };
}
const datos = { empresaId: 1, bancoId: 1, numero: ' 000123 ', beneficiario: 'PROVEEDOR', monto: 50, acumular: true };

test('cheques: un pago crea el cheque; el mismo número acumula y uno anulado se rechaza', async () => {
  const nuevo = crearTx();
  await registrarChequeEmitido(nuevo, datos);
  assert.equal(nuevo.cambios[0][1].numero, '000123');

  const repetido = crearTx({ id: 9, estado: 'PENDIENTE', monto: 30 });
  await registrarChequeEmitido(repetido, datos);
  assert.deepEqual(repetido.cambios, [['actualizar', { monto: 80 }]]);

  await assert.rejects(registrarChequeEmitido(crearTx({ id: 9, estado: 'ANULADO' }), datos), /anulado/);
  await assert.rejects(registrarChequeEmitido(crearTx({ id: 9, estado: 'PENDIENTE', proveedorId: 2 }), { ...datos, proveedorId: 3 }), /nombre de/);
});

test('cheques: anular el pago anula el cheque que nació de él, pero no uno emitido en Bancos', async () => {
  const delPago = crearTx();
  await liberarChequeDePago(delPago, { id: 1, chequeId: 9, monto: 50 });
  assert.deepEqual(delPago.cambios, [['actualizar', { estado: 'ANULADO' }]]);

  const deBancos = crearTx(null, 1);
  await liberarChequeDePago(deBancos, { id: 1, chequeId: 9, monto: 50 });
  assert.deepEqual(deBancos.cambios, []);
});
