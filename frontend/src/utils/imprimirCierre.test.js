import { describe, expect, it } from 'vitest';
import { documentoCierre } from './imprimirCierre';

const conteo = { cantidades: { billete10: 1, moneda50: 1 }, total: 10.5, esperado: 11, diferencia: -0.5, observacion: '<script>x</script>', usuarioNombre: 'Ana' };

describe('documentoCierre', () => {
  const html = documentoCierre({ fechaOperacion: '2027-01-01T00:00:00.000Z', nombreCaja: 'Caja General', arqueoCierre: { original: conteo, revisiones: [{ ...conteo, total: 11, diferencia: 0 }] } }, 'EMPRESA');

  it('muestra el conteo, los recuentos y la diferencia', () => {
    expect(html).toContain('01/01/2027');
    expect(html).toContain('Billete de $10.00');
    expect(html).toContain('Recuento 1');
    expect(html).toContain('$-0.50');
  });

  it('no lleva código y escapa el texto escrito por el usuario', () => {
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;');
  });
});
