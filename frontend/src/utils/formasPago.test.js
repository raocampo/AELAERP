import { describe, it, expect } from 'vitest';
import { nombreFormaPago, requiereBanco } from './formasPago';

describe('nombreFormaPago', () => {
  it('traduce el código SRI', () => {
    expect(nombreFormaPago({ formaPago: '01' })).toBe('Efectivo');
    expect(nombreFormaPago({ formaPago: '19' })).toBe('Tarjeta de crédito');
    expect(nombreFormaPago({ formaPago: '1' })).toBe('Efectivo');
  });
  it('prefiere el uid interno cuando lo hay', () => {
    expect(nombreFormaPago({ uid: 'TRF', formaPago: '20' })).toBe('Transferencia');
    expect(nombreFormaPago({ uid: 'APP', formaPago: '17' })).toMatch(/App móvil/);
  });
  it('si no conoce el código, lo muestra tal cual', () => {
    expect(nombreFormaPago({ formaPago: '99' })).toBe('99');
    expect(nombreFormaPago({})).toBe('Sin especificar');
  });
  it('requiereBanco sigue igual', () => {
    expect(requiereBanco({ uid: 'APP' })).toBe(true);
    expect(requiereBanco({ formaPago: '01' })).toBe(false);
  });
});
