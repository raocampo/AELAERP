import { describe, it, expect } from 'vitest';
import { nombreMovimiento, sentidoMovimiento } from './movimientosInventario';

describe('nombreMovimiento', () => {
  it('traduce los códigos conocidos', () => {
    expect(nombreMovimiento('VENTA_FACTURA')).toBe('Venta (factura)');
    expect(nombreMovimiento('AJUSTE_POSITIVO')).toBe('Ajuste +');
    expect(nombreMovimiento('TRANSFERENCIA_IN')).toBe('Transferencia recibida');
  });
  it('un código desconocido se vuelve legible', () => {
    expect(nombreMovimiento('ALGO_NUEVO')).toBe('Algo nuevo');
    expect(nombreMovimiento('')).toBe('—');
  });
});

describe('sentidoMovimiento', () => {
  it('compara stock anterior y nuevo', () => {
    expect(sentidoMovimiento({ stockAnterior: 5, stockNuevo: 12 })).toBe('entrada');
    expect(sentidoMovimiento({ stockAnterior: '12.000', stockNuevo: '10.000' })).toBe('salida');
    expect(sentidoMovimiento({ stockAnterior: 3, stockNuevo: 3 })).toBe('');
  });
});
