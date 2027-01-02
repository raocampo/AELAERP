import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { imprimirAlCargar } from './imprimirAlCargar';

const ventana = (readyState) => {
  const oyentes = {};
  return { document: { readyState }, focus: vi.fn(), print: vi.fn(), addEventListener: (e, fn) => { oyentes[e] = fn; }, oyentes };
};

describe('imprimirAlCargar', () => {
  it('imprime al terminar de cargar, una sola vez', () => {
    vi.useFakeTimers();
    const lista = ventana('complete');
    imprimirAlCargar(lista);
    const cargando = ventana('loading');
    imprimirAlCargar(cargando);
    vi.runAllTimers();
    expect(lista.print).toHaveBeenCalledTimes(1);
    expect(cargando.print).not.toHaveBeenCalled();
    cargando.oyentes.load();
    vi.runAllTimers();
    expect(cargando.print).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('los documentos de impresión no llevan código en línea', () => {
    for (const archivo of ['../components/Equipos/equiposUtils.js', '../components/TalentoHumano/Nomina.jsx', './reportPrint.js']) {
      expect(readFileSync(new URL(archivo, import.meta.url), 'utf8')).not.toContain('<script');
    }
  });
});
