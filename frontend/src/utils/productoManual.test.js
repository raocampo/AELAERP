import { describe, it, expect } from 'vitest';
import { codigoProductoManual, completarCodigosManuales } from './productoManual';

describe('productos creados desde líneas manuales', () => {
  it('genera un código legible desde la descripción', () => {
    expect(codigoProductoManual('Cable eléctrico #12 rojo', 36 ** 3)).toBe('CABELE12-1000');
    expect(codigoProductoManual('', 1)).toBe('PROD-1');
    expect(codigoProductoManual('Servicio técnico de mantenimiento preventivo').length).toBeLessThanOrEqual(14);
  });
  it('solo completa las líneas marcadas para el catálogo y sin código', () => {
    const r = completarCodigosManuales([
      { descripcion: 'Pintura blanca', crearEnCatalogo: true, codigoPrincipal: '' },
      { descripcion: 'Brocha', crearEnCatalogo: true, codigoPrincipal: 'BRO-01' },
      { descripcion: 'Flete', crearEnCatalogo: false, codigoPrincipal: '' },
    ], 100);
    expect(r[0].codigoPrincipal).toMatch(/^PINBLA-/);
    expect(r[1].codigoPrincipal).toBe('BRO-01');
    expect(r[2].codigoPrincipal).toBe('');
  });
});
