import { describe, expect, it } from 'vitest';
import { describirRuc } from './estadoRuc';

const base = { rucEmisor: '1790000000001', contribuyenteRimpe: true };

describe('describirRuc', () => {
  it('no asume activo cuando no hay dato', () => {
    expect(describirRuc({ ...base, estadoRuc: null }).titulo).toMatch(/no verificado/);
  });
  it('suspendido prevalece sobre el régimen', () => {
    expect(describirRuc({ ...base, estadoRuc: 'SUSPENDIDO' }).indicacion).toMatch(/No puede emitir/);
  });
  it('indica el comprobante según el régimen', () => {
    expect(describirRuc({ ...base, negocioPopular: true, estadoRuc: 'ACTIVO' }).indicacion).toMatch(/notas de venta/);
    expect(describirRuc({ ...base, estadoRuc: 'ACTIVO' }).indicacion).toMatch(/facturas/);
  });
  it('sin RUC configurado no muestra nada', () => {
    expect(describirRuc({})).toBeNull();
  });
});
