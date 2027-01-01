import { describe, expect, it } from 'vitest';
import { clasificarColumnas } from './tarjetasMovil';

const col = (texto, extra = {}) => ({ texto, ...extra });

describe('clasificarColumnas', () => {
  it('muestra proveedor, número, saldo y botones; el resto se abre', () => {
    const columnas = [col('Factura'), col('Cliente'), col('Fecha'), col('Total'), col('Cobrado'), col('N. Créd.'), col('Saldo'), col('Acciones', { conBotones: true })];
    expect(clasificarColumnas(columnas)).toEqual(['ref', 'titulo', 'detalle', 'detalle', 'detalle', 'detalle', 'importe', 'accion']);
  });

  it('usa el mes como título y deja dos datos a la vista', () => {
    const columnas = [col('Mes'), col('Facturas'), col('Notas de venta'), col('Efectivo'), col('Total')];
    expect(clasificarColumnas(columnas)).toEqual(['titulo', 'visible', 'detalle', 'detalle', 'importe']);
  });

  it('reconoce la casilla de selección', () => {
    const columnas = [col('', { soloCasilla: true }), col('Nombre'), col('RUC'), col('Teléfono')];
    expect(clasificarColumnas(columnas)).toEqual(['marca', 'titulo', 'ref', 'visible']);
  });
});
