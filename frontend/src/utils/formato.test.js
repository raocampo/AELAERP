import { describe, it, expect } from 'vitest';
import { fmtLinea, fmtNumero, fmtMoneda, normalizarDecimal } from './formato';

describe('formato de montos', () => {
  it('usa punto decimal y coma de miles', () => {
    expect(fmtNumero(6120.5)).toBe('6,120.50');
    expect(fmtMoneda(40.25)).toBe('$40.25');
    expect(fmtMoneda(-15.5)).toBe('-$15.50');
    expect(fmtMoneda(null)).toBe('$0.00');
    expect(fmtMoneda('35.755')).toBe('$35.76');
  });
  it('fmtLinea conserva hasta 4 decimales solo si hacen falta', () => {
    expect(fmtLinea(5)).toBe('5.00');
    expect(fmtLinea(1.2345)).toBe('1.2345');
  });
  it('normalizarDecimal acepta coma o punto', () => {
    expect(normalizarDecimal('20,25')).toBe('20.25');
    expect(normalizarDecimal('1.234,5')).toBe('1234.5');
    expect(normalizarDecimal('20.')).toBe('20.');
    expect(normalizarDecimal('abc12')).toBe('12');
    expect(normalizarDecimal('')).toBe('');
  });
});
