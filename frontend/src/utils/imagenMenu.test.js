import { describe, expect, it } from 'vitest';
import { medidasAjustadas, pesoKb } from './imagenMenu';

describe('imagenMenu', () => {
  it('reduce al lado máximo respetando la proporción', () => {
    expect(medidasAjustadas(4000, 3000)).toEqual({ ancho: 800, alto: 600 });
    expect(medidasAjustadas(1080, 1920)).toEqual({ ancho: 450, alto: 800 });
  });

  it('no agranda fotos pequeñas y tolera medidas inválidas', () => {
    expect(medidasAjustadas(500, 300)).toEqual({ ancho: 500, alto: 300 });
    expect(medidasAjustadas(0, 300)).toEqual({ ancho: 0, alto: 0 });
  });

  it('calcula el peso aproximado de una data URL', () => {
    expect(pesoKb('data:image/jpeg;base64,' + 'A'.repeat(4096))).toBe(3);
    expect(pesoKb('')).toBe(0);
  });
});
