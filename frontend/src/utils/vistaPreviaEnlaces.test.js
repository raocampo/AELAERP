import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { paginaEstadoOrden, VISTA_ESTADO_ORDEN } from '../../vistaPreviaEnlaces.js';

const index = fs.readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

describe('vista previa del enlace de la orden de servicio', () => {
  it('el index.html del sistema tiene imagen de vista previa absoluta', () => {
    expect(index).toMatch(/<meta property="og:image" content="https:\/\/[^"]+\.png"/);
  });

  it('estado-orden.html cambia título, descripción e imagen y conserva el resto', () => {
    const h = paginaEstadoOrden(index);
    expect(h).toContain(`<title>${VISTA_ESTADO_ORDEN.titulo}</title>`);
    expect(h).toContain(`<meta property="og:image" content="${VISTA_ESTADO_ORDEN.imagen}"`);
    expect(h).toContain(`<meta name="twitter:image" content="${VISTA_ESTADO_ORDEN.imagen}"`);
    expect(h).toContain(`<meta property="og:title" content="${VISTA_ESTADO_ORDEN.titulo}"`);
    expect(h).toContain('<meta property="og:image:width" content="1200"');
    expect(h).toContain('<div id="root"></div>');
    expect(h).not.toContain('og-aela.png');
    // Manifiesto propio: "Agregar a inicio" abre la orden (avisos push en iPhone).
    expect(h).toContain('<link rel="manifest" href="/manifest-orden.json" />');
    expect(h).not.toContain('href="/manifest.json"');
  });

  it('la imagen existe en public/', () => {
    expect(fs.existsSync(new URL('../../public/og-orden-servicio.png', import.meta.url))).toBe(true);
  });
});
