import { describe, expect, it } from 'vitest';
import { tipoPorIdentificacion } from './consumidorFinal';

describe('tipo según la identificación', () => {
  it('distingue cédula, RUC y consumidor final', () => {
    expect(tipoPorIdentificacion('1104097371')).toBe('05');
    expect(tipoPorIdentificacion(' 1791707059001 ')).toBe('04');
    expect(tipoPorIdentificacion('9999999999999')).toBe('');
    expect(tipoPorIdentificacion('12345')).toBe('');
  });
});
