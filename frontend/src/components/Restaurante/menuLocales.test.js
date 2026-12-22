import { describe, expect, it } from 'vitest';
import { alternarLocal, localesMarcados, platoEnLocal } from './menuLocales';

const LOCALES = [{ id: 1, nombre: 'Centro' }, { id: 2, nombre: 'Norte' }, { id: 3, nombre: 'Valle' }];

describe('menuLocales', () => {
  it('vacío en la base = todos los locales marcados', () => {
    expect(localesMarcados([], LOCALES)).toEqual([1, 2, 3]);
    expect(localesMarcados([2], LOCALES)).toEqual([2]);
  });

  it('desmarcar un local cuando estaban todos deja los demás', () => {
    expect(alternarLocal([], 2, LOCALES)).toEqual([1, 3]);
  });

  it('volver a marcar todos guarda [] (también los locales futuros)', () => {
    expect(alternarLocal([1, 3], 2, LOCALES)).toEqual([]);
  });

  it('no permite dejar el plato sin ningún local', () => {
    expect(alternarLocal([2], 2, LOCALES)).toBeNull();
  });

  it('filtra por local: vacío sale en todos', () => {
    expect(platoEnLocal({ sucursalesMenu: [] }, 2)).toBe(true);
    expect(platoEnLocal({ sucursalesMenu: [1] }, '2')).toBe(false);
    expect(platoEnLocal({ sucursalesMenu: [1] }, '')).toBe(true);
  });
});
