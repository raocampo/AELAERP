import { describe, it, expect } from 'vitest';
import { ocultoEnPlanBasico } from './sistema';

describe('plan Lite básico', () => {
  const basico = { planBasico: true };
  it('oculta módulos que no incluye', () => {
    for (const ruta of ['/contabilidad', '/bancos?tab=libro', '/talento-humano/nomina', '/ats', '/configuracion-sistema', '/auditoria']) {
      expect(ocultoEnPlanBasico(ruta, basico)).toBe(true);
    }
  });
  it('deja SRI, usuarios y ventas', () => {
    for (const ruta of ['/configuracion-sri', '/usuarios', '/pos', '/notas-venta', '/caja']) {
      expect(ocultoEnPlanBasico(ruta, basico)).toBe(false);
    }
  });
  it('no cambia los demás planes', () => {
    expect(ocultoEnPlanBasico('/contabilidad', { planBasico: false })).toBe(false);
    expect(ocultoEnPlanBasico('/bancos', null)).toBe(false);
  });
});
