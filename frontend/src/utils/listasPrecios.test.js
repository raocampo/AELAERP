import { describe, expect, it } from 'vitest';
import { aplicarPrecios, precioConLista } from './listasPrecios';

const lista = { descuentoPct: 10, fijos: { A: 7 } };

describe('precio de lista en la venta', () => {
  it('usa el precio fijo, si no el descuento, y sin lista el del catálogo', () => {
    expect(precioConLista(lista, { codigoPrincipal: 'A', precioUnitario: 10 })).toBe(7);
    expect(precioConLista(lista, { codigoPrincipal: 'B', precioUnitario: 20 })).toBe(18);
    expect(precioConLista(null, { codigoPrincipal: 'A', precioUnitario: '10' })).toBe(10);
  });
  it('no toca el precio del paquete ni las líneas sin producto', () => {
    expect(precioConLista(lista, { codigoPrincipal: 'A', precioPaquete: 50 }, true)).toBe(50);
    expect(aplicarPrecios([{ codigoPrincipal: 'A', precioUnitario: 10 }, { codigoPrincipal: 'A', esPaquete: true, precioUnitario: 50 }, { codigoPrincipal: '', precioUnitario: 3 }], { A: 7 }, true)
      .map((l) => l.precioUnitario)).toEqual(['7', 50, 3]);
  });
});
