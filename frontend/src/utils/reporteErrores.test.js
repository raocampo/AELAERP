import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prepararReporte } from './reporteErrores';

describe('reporte de errores del navegador', () => {
  it('no envía consultas de direcciones', () => {
    const error = new Error('Falló https://x.ec/ver?token=abc');
    error.stack = 'Error\n    at f (https://x.ec/assets/a.js?t=secreto:10:5)';
    const r = prepararReporte('error', error, { pathname: '/clientes' });
    expect(JSON.stringify(r)).not.toMatch(/abc|secreto/);
    expect(r.pila).toContain('a.js:10:5');
    expect(r.ruta).toBe('/clientes');
  });

  it('omite extensiones, respuestas HTTP y versiones nuevas', () => {
    const deExtension = Object.assign(new Error('x'), { stack: 'at chrome-extension://abc/c.js:1:1' });
    expect(prepararReporte('error', deExtension)).toBeNull();
    expect(prepararReporte('promesa', Object.assign(new Error('Request failed'), { isAxiosError: true }))).toBeNull();
    expect(prepararReporte('promesa', new TypeError('Failed to fetch dynamically imported module: /assets/a.js'))).toBeNull();
    expect(prepararReporte('error', 'Script error.')).toBeNull();
  });

  it('descarta nombres, direcciones y valores de formulario antes de enviar', () => {
    const error = new TypeError('No se pudo guardar Juan Pérez en Av Siempre Viva');
    error.stack = 'TypeError: Juan Pérez\n at JuanPerez (https://x.ec/assets/index-a1.js:10:5)';
    const r = prepararReporte('pantalla', error, { pathname: '/clientes/Juan-Perez' });
    expect(r.mensaje).toBe('TypeError');
    expect(r.ruta).toBe('/clientes');
    expect(JSON.stringify(r)).not.toMatch(/Juan|Pérez|Siempre|Viva/);
  });
});

describe('cabeceras de la web', () => {
  const leer = (ruta) => JSON.parse(fs.readFileSync(new URL(ruta, import.meta.url), 'utf8'));
  const globales = (cfg) => cfg.headers.find((h) => h.source === '/(.*)').headers;

  it('los dos vercel.json publican las mismas', () => {
    expect(globales(leer('../../vercel.json'))).toEqual(globales(leer('../../../vercel.json')));
  });

  it('CSP solo informa; HSTS y anti-marco activos', () => {
    const claves = Object.fromEntries(globales(leer('../../vercel.json')).map((h) => [h.key, h.value]));
    expect(claves['Content-Security-Policy']).toBeUndefined();
    expect(claves['Content-Security-Policy-Report-Only']).toContain("default-src 'self'");
    expect(claves['Strict-Transport-Security']).toContain('max-age=');
    expect(claves['X-Frame-Options']).toBe('SAMEORIGIN');
  });
});
