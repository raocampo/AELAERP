import { describe, expect, it } from 'vitest';
import { datosDeFicha, vencimientoSugerido } from './fichaProveedor';

describe('sugerencias de la ficha del proveedor', () => {
  it('calcula el vencimiento desde la fecha de emisión, cruzando mes y año', () => {
    expect(vencimientoSugerido('2026-12-15', 30)).toBe('2027-01-14');
    expect(vencimientoSugerido('2028-02-28', 1)).toBe('2028-02-29');
  });
  it('no propone nada sin plazo o sin fecha', () => {
    expect(vencimientoSugerido('2027-01-01', null)).toBeNull();
    expect(vencimientoSugerido('2027-01-01', 0)).toBeNull();
    expect(vencimientoSugerido('', 30)).toBeNull();
  });
  it('muestra solo lo confirmado', () => {
    expect(datosDeFicha({ agenteRetencion: 'POR_CONFIRMAR', regimen: '', creditoDias: null })).toEqual([]);
    expect(datosDeFicha({ agenteRetencion: 'SI', creditoDias: 15 })).toEqual(['Es agente de retención', 'Crédito: 15 días']);
  });
});
