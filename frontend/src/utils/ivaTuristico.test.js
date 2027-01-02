import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { opcionesIvaFactura, errorIvaFactura } from './ivaFactura';
import { puedeUsarIvaTuristico } from './ivaTuristico';
import { puedeUsarIvaTuristico as puedeEnApp } from '../../../mobile/utils/ivaTuristico';
import SelectorIvaFactura from '../components/shared/SelectorIvaFactura';
import calendario from '../../../backend/data/ivaTuristico.json';

const detalle = { codigoPrincipal: 'HOTEL', ivaPorcentaje: 8 };
const sistema = {
  establecimientoSri: '002',
  periodosIvaTuristico: calendario.periodos,
  productosTuristicos: [{ codigoPrincipal: 'HOTEL', actividadTuristica: 'alojamiento' }],
  ivaTuristicoOpciones: { establecimientos: [{ establecimiento: '002', desde: '2026-01-01', hasta: '2026-12-31', actividades: ['alojamiento'], registroTurismo: 'TEST', luaf: 'TEST' }] },
};
const contexto = { sistema, detalle };

describe('IVA turístico en web y app', () => {
  it('ofrece el 8% exclusivamente dentro de los períodos verificados y con habilitación', () => {
    expect(opcionesIvaFactura('2026-11-02', contexto).map((o) => o.valor)).toContain(8);
    expect(opcionesIvaFactura('2026-11-02').map((o) => o.valor)).not.toContain(8);
    expect(opcionesIvaFactura('2026-11-02', { ...contexto, establecimiento: '001' }).map((o) => o.valor)).not.toContain(8);
    expect(opcionesIvaFactura('2027-01-04', contexto).map((o) => o.valor)).not.toContain(8);
    expect(opcionesIvaFactura('2026-11-02', { ...contexto, detalle: { codigoPrincipal: 'ROPA' } }).map((o) => o.valor)).not.toContain(8);
    expect(opcionesIvaFactura('2026-11-02', contexto).map((o) => o.valor)).not.toContain(12);
  });
  it('web y app coinciden en todos los extremos de los decretos y en fechas sin reducción', () => {
    for (const fecha of [...calendario.periodos.flatMap((p) => [p.desde, p.hasta]), '2026-11-04', '2026-12-25', '2027-01-04']) {
      expect(puedeEnApp(detalle, sistema, fecha)).toBe(puedeUsarIvaTuristico(fecha, contexto));
    }
  });
  it('un carrito mixto admite 8 y 15; cambiar de establecimiento o fecha exige corregir el 8 antes de emitir', () => {
    const carrito = [detalle, { codigoPrincipal: 'ROPA', ivaPorcentaje: 15 }];
    expect(errorIvaFactura(carrito, '2026-11-02', { sistema })).toBe('');
    expect(errorIvaFactura(carrito, '2026-11-04', { sistema })).toMatch(/HOTEL.*8%/);
    expect(errorIvaFactura(carrito, '2026-11-02', { sistema, establecimiento: '001' })).toMatch(/8%/);
    expect(carrito[0].ivaPorcentaje).toBe(8);
  });
  it('selector muestra el 8% disponible o preserva el valor inválido con aviso visible', () => {
    const html = renderToStaticMarkup(createElement(SelectorIvaFactura, { value: 8, fechaEmision: '2026-11-02', ...contexto, onChange() {} }));
    expect(html).toContain('8% turismo');
    expect(html).toContain('aria-invalid="false"');
    const invalido = renderToStaticMarkup(createElement(SelectorIvaFactura, { value: 8, fechaEmision: '2026-11-04', ...contexto, onChange() {} }));
    expect(invalido).toContain('8% (no disponible)');
    expect(invalido).toContain('aria-invalid="true"');
  });
  it('transporte aéreo usa la fecha del vuelo con independencia de la emisión', () => {
    const vuelos = { ...sistema, productosTuristicos: [{ codigoPrincipal: 'HOTEL', actividadTuristica: 'transporte_aereo' }], ivaTuristicoOpciones: { establecimientos: [{ ...sistema.ivaTuristicoOpciones.establecimientos[0], actividades: ['transporte_aereo'] }] } };
    expect(puedeUsarIvaTuristico('2026-10-20', { sistema: vuelos, detalle: { ...detalle, fechaServicioTuristico: '2026-11-02' } })).toBe(true);
    expect(puedeEnApp({ ...detalle, fechaServicioTuristico: '2026-11-02' }, vuelos, '2026-10-20')).toBe(true);
    expect(puedeUsarIvaTuristico('2026-11-02', { sistema: vuelos, detalle })).toBe(false);
  });
});
