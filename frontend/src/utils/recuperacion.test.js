import { beforeEach, describe, expect, it, vi } from 'vitest';
import { esErrorDeVersion, recuperarVersion } from './recuperacion';

describe('recuperación tras publicar una versión', () => {
  let recargas;
  let borradas;
  beforeEach(() => {
    recargas = vi.fn();
    borradas = [];
    const memoria = new Map();
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('window', { location: { reload: recargas } });
    vi.stubGlobal('sessionStorage', { getItem: (k) => memoria.get(k) ?? null, setItem: (k, v) => memoria.set(k, v) });
    vi.stubGlobal('caches', { keys: async () => ['aela-app-v7', 'aela-api-v3'], delete: async (n) => borradas.push(n) });
  });

  it('reconoce los mensajes de Chrome, Firefox y Safari', () => {
    for (const message of [
      'Failed to fetch dynamically imported module: https://x/assets/a.js',
      'error loading dynamically imported module',
      'Importing a module script failed.',
      "'text/html' is not a valid JavaScript MIME type.",
      'Unable to preload CSS for /assets/a.css',
    ]) expect(esErrorDeVersion(new Error(message))).toBe(true);
    expect(esErrorDeVersion(new Error('x is not a function'))).toBe(false);
  });

  it('recarga una sola vez y conserva la caché de datos', async () => {
    expect(recuperarVersion()).toBe(true);
    expect(recuperarVersion()).toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(recargas).toHaveBeenCalledTimes(1);
    expect(borradas).toEqual(['aela-app-v7']);
  });

  it('sin conexión no borra ni recarga', () => {
    vi.stubGlobal('navigator', { onLine: false });
    expect(recuperarVersion()).toBe(false);
    expect(recargas).not.toHaveBeenCalled();
  });
});
