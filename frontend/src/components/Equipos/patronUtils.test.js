import { describe, expect, it } from 'vitest';
import { agregarPunto, claveLegible, patronDesdeTexto, textoDesdePatron } from './patronUtils';

describe('patrón de desbloqueo', () => {
  it('se guarda y se lee como PATRON:1-5-9-6', () => {
    expect(textoDesdePatron([1, 5, 9, 6])).toBe('PATRON:1-5-9-6');
    expect(textoDesdePatron([])).toBe('');
    expect(patronDesdeTexto('PATRON:1-5-9-6')).toEqual([1, 5, 9, 6]);
    expect(patronDesdeTexto('patron: 3-2-1')).toEqual([3, 2, 1]);
  });
  it('una clave escrita no es patrón', () => {
    expect(patronDesdeTexto('1234')).toBeNull();
    expect(patronDesdeTexto('patrón 1-5-9-6')).toBeNull();
    expect(patronDesdeTexto('PATRON:1-1')).toBeNull();
    expect(patronDesdeTexto('PATRON:0-5')).toBeNull();
    expect(claveLegible('1234')).toBe('1234');
    expect(claveLegible('PATRON:7-5-3')).toBe('Patrón 7-5-3');
  });
  it('incluye el punto intermedio al saltarlo, como Android', () => {
    expect(agregarPunto([1], 3)).toEqual([1, 2, 3]);
    expect(agregarPunto([1], 9)).toEqual([1, 5, 9]);
    expect(agregarPunto([7], 1)).toEqual([7, 4, 1]);
    expect(agregarPunto([2, 1], 3)).toEqual([2, 1, 3]); // el 2 ya estaba
    expect(agregarPunto([1], 6)).toEqual([1, 6]); // movimiento de caballo: sin intermedio
    expect(agregarPunto([1, 5], 5)).toEqual([1, 5]); // no repite
  });
});
