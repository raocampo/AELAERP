import { describe, it, expect } from 'vitest';
import { filasVisibles } from './arbolCuentas';

const filas = [
  { codigo: '1', nivel: 1 }, { codigo: '1.1', nivel: 2 }, { codigo: '1.1.01', nivel: 3 },
  { codigo: '2', nivel: 1 }, { codigo: '2.1', nivel: 2 },
];
const codigos = (abiertas) => filasVisibles(filas, (c) => abiertas.includes(c)).map((f) => f.codigo);

describe('filasVisibles', () => {
  it('empieza mostrando solo las cuentas principales', () => {
    expect(codigos([])).toEqual(['1', '2']);
  });

  it('desglosa un nivel cada vez', () => {
    expect(codigos(['1'])).toEqual(['1', '1.1', '2']);
    expect(codigos(['1', '1.1'])).toEqual(['1', '1.1', '1.1.01', '2']);
  });

  it('no muestra nietos de una cuenta cerrada', () => {
    expect(codigos(['1.1'])).toEqual(['1', '2']);
  });
});
