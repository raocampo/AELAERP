import { describe, expect, it } from 'vitest';
import { PATRONES_CODE128, valoresCode128, svgCode128 } from './code128';

describe('Code 128', () => {
  it('la tabla tiene 107 símbolos distintos de 11 módulos (el de parada, 13)', () => {
    expect(PATRONES_CODE128).toHaveLength(107);
    expect(new Set(PATRONES_CODE128).size).toBe(107);
    PATRONES_CODE128.slice(0, 106).forEach((p) => {
      expect(p.split('').reduce((a, b) => a + Number(b), 0)).toBe(11);
    });
    expect(PATRONES_CODE128[106].split('').reduce((a, b) => a + Number(b), 0)).toBe(13);
  });
  it('dígito de control (módulo 103 de la suma ponderada)', () => {
    // P=48 J=42 J=42 1=17 2=18 3=19 C=35:
    // 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879 → 879 mod 103 = 55.
    const v = valoresCode128('PJJ123C');
    expect(v[0]).toBe(104);
    expect(v[v.length - 2]).toBe(55);
    expect(PATRONES_CODE128[104]).toBe('211214');
    expect(PATRONES_CODE128[33]).toBe('111323');
    expect(v[v.length - 1]).toBe(106);
  });
  it('genera el SVG y rechaza caracteres fuera del juego B', () => {
    expect(svgCode128('SS-ABCD2345')).toMatch(/^<svg[^>]+viewBox="0 0 \d+ 40"/);
    expect(() => valoresCode128('ñ')).toThrow(/no válido/);
    expect(() => valoresCode128('')).toThrow();
  });
});
