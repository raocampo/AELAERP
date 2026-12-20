import { describe, expect, it } from 'vitest';
import { datosPagoSaldo, etiquetaPagoAnticipo } from './tradeInUtils';

describe('saldo a favor del cliente como forma de pago (2026-12-20)', () => {
  it('trade-in: lleva tradeInId y su clave', () => {
    const d = datosPagoSaldo({ tipo: 'TRADEIN', clave: 'TI-4', id: 4, numero: 12, saldo: 250 });
    expect(d).toMatchObject({ saldoClave: 'TI-4', tradeInId: 4, saldoDisponible: 250 });
    expect(d.anticipoId).toBeUndefined();
    expect(d.etiqueta).toContain('trade-in N.° 12');
  });
  it('anticipo: lleva anticipoId, sin tradeInId, y nombra la orden', () => {
    const d = datosPagoSaldo({ tipo: 'ANTICIPO', anticipoId: 9, numero: 'ANT-CLI-202612-0001', saldo: 20, ordenNumero: 15 });
    expect(d).toMatchObject({ saldoClave: 'ANT-9', anticipoId: 9, saldoDisponible: 20 });
    expect(d.tradeInId).toBeUndefined();
    expect(d.etiqueta).toBe('Anticipo ANT-CLI-202612-0001 (orden N.° 15)');
    expect(etiquetaPagoAnticipo('ANT-1')).toBe('Anticipo ANT-1');
  });
});
