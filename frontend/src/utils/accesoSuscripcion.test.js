import { describe, it, expect } from 'vitest';
import { leerAcceso, fechaCivilSuscripcion, fechaVencimientoEC } from './accesoSuscripcion';
import { errorDefinitivo } from './offlineUtils';

describe('fechas y acceso de suscripción', () => {
  it('muestra el día elegido tanto para datos históricos como corregidos y fechas del formulario', () => {
    expect(fechaCivilSuscripcion('2026-12-29T00:00:00.000Z')).toBe('2026-12-29');
    expect(fechaCivilSuscripcion('2026-12-30T04:59:59.999Z')).toBe('2026-12-29');
    expect(fechaVencimientoEC('2026-12-30T04:59:59.999Z')).toBe('29/12/2026');
  });
  it('detecta el vencimiento mientras no hay conexión sin borrar datos', () => {
    const storage = { getItem: () => JSON.stringify({ modo: 'normal', fechaVencimiento: '2026-12-30T04:59:59.999Z' }) };
    expect(leerAcceso(storage, new Date('2026-12-30T04:59:59.999Z').getTime()).modo).toBe('normal');
    expect(leerAcceso(storage, new Date('2026-12-30T05:00:00.000Z').getTime()).modo).toBe('lectura');
    expect(errorDefinitivo(402)).toBe(false);
    expect(errorDefinitivo(422)).toBe(true);
  });
});
