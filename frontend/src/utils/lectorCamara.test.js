import { describe, it, expect } from 'vitest';
import { crearFiltroRepetidos, mensajeErrorCamara } from './lectorCamara';

describe('crearFiltroRepetidos', () => {
  it('ignora el mismo código mientras sigue frente a la cámara', () => {
    let t = 0;
    const aceptar = crearFiltroRepetidos(1500, () => t);
    expect(aceptar('123')).toBe(true);
    t = 500;
    expect(aceptar('123')).toBe(false);
    t = 1800; // sigue frente a la cámara: el plazo se renueva
    expect(aceptar('123')).toBe(false);
    t = 3400; // se retiró y se volvió a mostrar
    expect(aceptar('123')).toBe(true);
  });

  it('acepta enseguida un código distinto', () => {
    let t = 0;
    const aceptar = crearFiltroRepetidos(1500, () => t);
    expect(aceptar('123')).toBe(true);
    t = 100;
    expect(aceptar('456')).toBe(true);
    t = 200;
    expect(aceptar('123')).toBe(true);
  });
});

describe('mensajeErrorCamara', () => {
  it('explica el permiso denegado y la falta de cámara', () => {
    expect(mensajeErrorCamara({ name: 'NotAllowedError' })).toMatch(/permiso/);
    expect(mensajeErrorCamara({ name: 'NotFoundError' })).toMatch(/celular/);
    expect(mensajeErrorCamara(new Error('x'))).toMatch(/No se pudo abrir/);
  });
});
