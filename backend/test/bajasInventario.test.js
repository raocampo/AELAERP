const test = require('node:test');
const assert = require('node:assert/strict');
const bi = require('../utils/bajasInventario');

const completa = {
  estado: 'REGISTRADA', destino: 'DESTRUCCION', representanteLegal: 'Ana Ruiz', bodeguero: 'Luis Paz', contador: 'María Pérez',
  declaracionFecha: new Date('2026-12-10T00:00:00Z'), declaracionNotaria: 'Notaría 5 de Quito',
};

test('faltantesJustificacion: destrucción completa queda justificada', () => {
  assert.deepEqual(bi.faltantesJustificacion(completa), []);
  assert.equal(bi.estaJustificada(completa), true);
});

test('faltantesJustificacion: exige comparecientes y datos de la declaración', () => {
  const f = bi.faltantesJustificacion({ estado: 'REGISTRADA', destino: 'DESTRUCCION' });
  assert.deepEqual(f, ['representante legal', 'bodeguero', 'contador', 'fecha de la declaración juramentada', 'notaría o juzgado']);
});

test('faltantesJustificacion: la donación exige la entidad beneficiaria con RUC', () => {
  const donacion = { ...completa, destino: 'DONACION' };
  assert.deepEqual(bi.faltantesJustificacion(donacion), ['entidad beneficiaria', 'RUC de la entidad beneficiaria']);
  assert.equal(bi.estaJustificada({ ...donacion, beneficiarioNombre: 'Fundación X', beneficiarioRuc: '1790011223001' }), true);
});

test('estaJustificada: una baja anulada nunca cuenta como justificada', () => {
  assert.equal(bi.estaJustificada({ ...completa, estado: 'ANULADA' }), false);
});

test('resumenBajas separa justificadas y pendientes y omite anuladas', () => {
  const r = bi.resumenBajas([
    { ...completa, causa: 'CADUCIDAD', total: '100.50' },
    { estado: 'REGISTRADA', destino: 'DESTRUCCION', causa: 'DANO', total: 40 },
    { ...completa, estado: 'ANULADA', causa: 'DANO', total: 999 },
  ]);
  assert.deepEqual(
    [r.cantidad, r.total, r.justificadas, r.totalJustificado, r.pendientes, r.totalPendiente],
    [2, 140.5, 1, 100.5, 1, 40],
  );
  assert.deepEqual(r.porCausa, { CADUCIDAD: 100.5, DANO: 40 });
});
