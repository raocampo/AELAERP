const test = require('node:test');
const assert = require('node:assert/strict');
const op = require('../utils/activosFijosOperacion');
const { contenidoQr } = require('../utils/pdfActivosFijos');

test('normalizarCamposFicha genera claves, valida listas y repetidos', () => {
  const campos = op.normalizarCamposFicha([
    { etiqueta: 'Número de motor', tipo: 'texto' },
    { etiqueta: 'Combustible', tipo: 'lista', opciones: 'Gasolina, Diésel ,' },
    { etiqueta: 'Kilometraje', tipo: 'numero' },
    { etiqueta: 'Otro', tipo: 'desconocido' },
  ]);
  assert.deepEqual(campos.map((c) => c.clave), ['numeroDeMotor', 'combustible', 'kilometraje', 'otro']);
  assert.deepEqual(campos[1].opciones, ['Gasolina', 'Diésel']);
  assert.equal(campos[3].tipo, 'texto');
  assert.equal(op.normalizarCamposFicha(null), null);
  assert.throws(() => op.normalizarCamposFicha([{ etiqueta: 'Color' }, { etiqueta: 'color' }]), /repetido/);
  assert.throws(() => op.normalizarCamposFicha([{ etiqueta: 'Tipo', tipo: 'lista', opciones: [] }]), /sin opciones/);
});

test('normalizarEspecificaciones conserva solo los campos de la categoría con su tipo', () => {
  const campos = op.CAMPOS_FICHA_PREDETERMINADOS.VEH;
  const r = op.normalizarEspecificaciones(campos, {
    placa: ' PBA-1234 ', anioModelo: '2024', combustible: 'Diésel', matriculaHasta: '2027-03-15', intruso: 'x', color: '',
  });
  assert.deepEqual(r, { placa: 'PBA-1234', anioModelo: 2024, combustible: 'Diésel', matriculaHasta: '2027-03-15' });
  assert.throws(() => op.normalizarEspecificaciones(campos, { anioModelo: 'dos mil' }), /debe ser un número/);
  assert.throws(() => op.normalizarEspecificaciones(campos, { combustible: 'Leña' }), /debe ser una de/);
  assert.equal(op.normalizarEspecificaciones(campos, { color: ' ' }), null);
});

test('sumarMeses respeta fin de mes', () => {
  assert.equal(op.sumarMeses('2026-01-31', 1).toISOString().slice(0, 10), '2026-02-28');
  assert.equal(op.sumarMeses('2026-06-15', 6).toISOString().slice(0, 10), '2026-12-15');
  assert.equal(op.sumarMeses('2026-11-30', 3).toISOString().slice(0, 10), '2027-02-28');
});

test('codigoDesdeLectura acepta el código o la URL del QR de la etiqueta', () => {
  assert.equal(op.codigoDesdeLectura(' af-00012 '), 'AF-00012');
  assert.equal(op.codigoDesdeLectura('https://aela.corpsimtelec.com/activos-fijos?codigo=AF-00012'), 'AF-00012');
  assert.equal(op.codigoDesdeLectura(contenidoQr('AF-00007', 'https://aela.corpsimtelec.com/')), 'AF-00007');
  assert.equal(contenidoQr('AF-00007', ''), 'AF-00007');
});

test('resumenToma cuenta resultados y avance', () => {
  const r = op.resumenToma([
    { resultado: 'ENCONTRADO' }, { resultado: 'ENCONTRADO' }, { resultado: 'OTRA_UBICACION' },
    { resultado: 'NO_ENCONTRADO' }, { resultado: 'PENDIENTE' },
  ]);
  assert.deepEqual([r.total, r.ENCONTRADO, r.OTRA_UBICACION, r.NO_ENCONTRADO, r.PENDIENTE, r.verificados, r.avance], [5, 2, 1, 1, 1, 4, 80]);
});
