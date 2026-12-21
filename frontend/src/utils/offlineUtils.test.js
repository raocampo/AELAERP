import { describe, expect, it } from 'vitest';
import {
  normalizarTexto, filtrarCatalogo, esErrorDeRed, errorDefinitivo,
  mensajeDeRespuesta, cabecerasParaReenvio, claveCacheEmpresa,
} from './offlineUtils';

describe('modo sin conexión: utilidades', () => {
  it('normaliza tildes y mayúsculas', () => {
    expect(normalizarTexto('  JOSÉ Pérez ')).toBe('jose perez');
  });

  it('busca en el catálogo guardado por varias palabras y prioriza el código exacto', () => {
    const lista = [
      { nombre: 'Arroz Flor 2kg', codigoPrincipal: 'ARZ2' },
      { nombre: 'Azúcar morena', codigoPrincipal: 'AZ1' },
      { nombre: 'Arroz integral', codigoPrincipal: 'ARZ' },
    ];
    expect(filtrarCatalogo(lista, 'arroz', ['nombre', 'codigoPrincipal']).map((p) => p.codigoPrincipal)).toEqual(['ARZ2', 'ARZ']);
    expect(filtrarCatalogo(lista, 'arz', ['nombre', 'codigoPrincipal'])[0].codigoPrincipal).toBe('ARZ');
    expect(filtrarCatalogo(lista, 'azucar', ['nombre'])).toHaveLength(1);
    expect(filtrarCatalogo(lista, 'arroz flor', ['nombre'])).toHaveLength(1);
    expect(filtrarCatalogo(lista, '', ['nombre'])).toEqual([]);
    expect(filtrarCatalogo(null, 'x', ['nombre'])).toEqual([]);
  });

  it('distingue la falta de conexión de un error del servidor', () => {
    expect(esErrorDeRed({ message: 'Network Error' }, true)).toBe(true);
    expect(esErrorDeRed({ response: { status: 400, data: { mensaje: 'x' } } }, true)).toBe(false);
    expect(esErrorDeRed({ response: { status: 503, data: 'Offline' } }, true)).toBe(true);
    expect(esErrorDeRed({ response: { status: 503, data: { mensaje: 'mantenimiento' } } }, true)).toBe(false);
    expect(esErrorDeRed({ code: 'ERR_CANCELED' }, true)).toBe(false);
    expect(esErrorDeRed({ response: { status: 500 } }, false)).toBe(true);
  });

  it('errores definitivos al sincronizar', () => {
    expect(errorDefinitivo(400)).toBe(true);
    expect(errorDefinitivo(403)).toBe(true);
    expect(errorDefinitivo(422)).toBe(true);
    expect(errorDefinitivo(401)).toBe(false);
    expect(errorDefinitivo(429)).toBe(false);
    expect(errorDefinitivo(500)).toBe(false);
  });

  it('mensaje legible de la respuesta', () => {
    expect(mensajeDeRespuesta({ mensaje: 'La caja del día se encuentra cerrada' }, 400)).toBe('La caja del día se encuentra cerrada');
    expect(mensajeDeRespuesta({ error: 'Clave no válida' }, 401)).toBe('Clave no válida');
    expect(mensajeDeRespuesta(null, 502)).toBe('El servidor respondió 502');
  });

  it('al reenviar usa la sesión actual pero la empresa y la caja de cuando se registró', () => {
    const original = { Authorization: 'Bearer viejo', 'X-Tenant-Slug': 'tienda', 'X-Caja-Id': '2', 'Content-Type': 'application/json' };
    const r = cabecerasParaReenvio(original, { Authorization: 'Bearer nuevo', 'X-Tenant-Slug': 'otra', 'X-Caja-Id': '9' });
    expect(r).toEqual({ Authorization: 'Bearer nuevo', 'X-Tenant-Slug': 'tienda', 'X-Caja-Id': '2', 'Content-Type': 'application/json' });
    expect(cabecerasParaReenvio(original, {}).Authorization).toBe('Bearer viejo');
  });

  it('la caché de catálogos es por empresa', () => {
    const storage = { getItem: (k) => ({ aela_empresa: '{"id":7}', aela_tenant_slug: 'tienda' })[k] ?? null };
    expect(claveCacheEmpresa('proveedores', storage)).toBe('tienda:7:proveedores');
    expect(claveCacheEmpresa('x', { getItem: () => null })).toBe(':' + ':x');
  });
});
