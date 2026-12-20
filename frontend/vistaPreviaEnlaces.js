// Textos e imagen de la vista previa del enlace de consulta de la orden de
// servicio técnico (el que el taller envía por WhatsApp). Imagen:
// public/og-orden-servicio.png, generada con scripts/og-imagen/generar.js.
export const VISTA_ESTADO_ORDEN = {
  titulo: 'Estado de su orden de servicio técnico',
  descripcion: 'Revise en qué va la reparación de su equipo y cuándo puede retirarlo.',
  imagen: 'https://aela.corpsimtelec.com/og-orden-servicio.png',
  alt: 'Consulta en línea del estado de la reparación de su equipo.',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// Reemplaza el contenido de una etiqueta <meta> (por property o name).
function meta(html, atributo, clave, valor) {
  const re = new RegExp(`(<meta\\s+${atributo}="${clave.replace(/[:.]/g, '\\$&')}"\\s+content=")[^"]*(")`);
  if (!re.test(html)) throw new Error(`index.html no tiene <meta ${atributo}="${clave}">`);
  return html.replace(re, `$1${esc(valor)}$2`);
}

export function paginaEstadoOrden(indexHtml, v = VISTA_ESTADO_ORDEN) {
  let h = indexHtml.replace(/<title>[^<]*<\/title>/, `<title>${esc(v.titulo)}</title>`);
  h = meta(h, 'name', 'description', v.descripcion);
  h = meta(h, 'property', 'og:title', v.titulo);
  h = meta(h, 'property', 'og:description', v.descripcion);
  h = meta(h, 'property', 'og:image', v.imagen);
  h = meta(h, 'property', 'og:image:alt', v.alt);
  h = meta(h, 'name', 'twitter:image', v.imagen);
  // Manifiesto propio (2026-12-20): en iPhone, "Agregar a inicio" desde la
  // página de la orden abre la orden (no el inicio de sesión del sistema) y
  // así puede recibir los avisos push.
  h = h.replace(/<link\s+rel="manifest"\s+href="[^"]*"\s*\/?>/, '<link rel="manifest" href="/manifest-orden.json" />');
  return h;
}
