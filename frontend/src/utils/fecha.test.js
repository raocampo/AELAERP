import { describe, it, expect } from 'vitest';
import { fechaLimiteAnulacionSri, ventanaLibreAnulacionVencida } from './fecha';

describe('plazo de anulación en el SRI (Res. NAC-DGERCGC25-00000014/17)', () => {
  it('es el día 7 del mes siguiente, inclusive', () => {
    expect(fechaLimiteAnulacionSri('2026-08-15')).toBe('2026-09-07');
    expect(ventanaLibreAnulacionVencida('2026-08-15', new Date(2026, 8, 7, 23, 59))).toBe(false);
    expect(ventanaLibreAnulacionVencida('2026-08-15', new Date(2026, 8, 8, 0, 0))).toBe(true);
  });
  it('pasa al lunes si el día 7 cae en fin de semana', () => {
    expect(fechaLimiteAnulacionSri('2026-10-20')).toBe('2026-11-09');
  });
  it('respeta el cruce de año', () => {
    expect(fechaLimiteAnulacionSri('2026-12-20')).toBe('2027-01-07');
  });
});
