import { describe, it, expect } from 'vitest';
import { campoDestinoLector, urlCrearProducto } from './lectorProducto';

describe('campoDestinoLector', () => {
  it('en automático llena primero el principal y luego el auxiliar', () => {
    expect(campoDestinoLector({ codigoPrincipal: '', codigoAuxiliar: '' })).toBe('codigoPrincipal');
    expect(campoDestinoLector({ codigoPrincipal: 'ATUN-01', codigoAuxiliar: '' })).toBe('codigoAuxiliar');
    expect(campoDestinoLector({ codigoPrincipal: '  ', codigoAuxiliar: 'X' })).toBe('codigoPrincipal');
    expect(campoDestinoLector({ codigoPrincipal: 'A', codigoAuxiliar: 'B' })).toBe('codigoPrincipal');
  });

  it('respeta el campo elegido por el usuario', () => {
    expect(campoDestinoLector({ codigoPrincipal: '', codigoAuxiliar: '' }, 'codigoAuxiliar')).toBe('codigoAuxiliar');
  });
});

describe('urlCrearProducto', () => {
  it('codifica el código en la dirección', () => {
    expect(urlCrearProducto(' 7861111431144 ')).toBe('/productos?nuevo=7861111431144');
    expect(urlCrearProducto('A B/1')).toBe('/productos?nuevo=A%20B%2F1');
  });
});
