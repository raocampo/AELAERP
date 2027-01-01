import { describe, expect, it } from 'vitest';
import { clasificarColumnas, formaDeTabla } from './tarjetasMovil';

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

describe('formaDeTabla', () => {
  const columnas = (n) => Array.from({ length: n }, (_, i) => col(`Columna ${i}`));

  it('deja como tabla los resúmenes cortos', () => {
    expect(formaDeTabla({ columnas: columnas(4) })).toBe('compacta');
  });

  it('deja como tabla un resumen con totales', () => {
    expect(formaDeTabla({ columnas: columnas(6), conTotales: true })).toBe('compacta');
  });

  it('usa tarjetas en listas con acciones o muy anchas', () => {
    expect(formaDeTabla({ columnas: [...columnas(3), col('Acciones', { conBotones: true })] })).toBe('tarjetas');
    expect(formaDeTabla({ columnas: columnas(7) })).toBe('tarjetas');
  });

  it('arma fichas donde se escribe', () => {
    expect(formaDeTabla({ columnas: columnas(8), conCampos: true })).toBe('formulario');
  });
});
