# 2026-12-19 — Imagen de vista previa del enlace de la orden en WhatsApp

## Pedido

Faltaba la imagen del sistema que aparece cuando se envía por WhatsApp al cliente el mensaje del ingreso del equipo a reparación.

## Causa

El mensaje lleva el enlace de consulta `/estado-orden/...`. WhatsApp arma la vista previa leyendo las etiquetas `og:` del HTML, sin ejecutar React. El `index.html` del sistema no tenía ninguna, por eso el enlace salía sin imagen ni título.

## Implementado

- **Imagen** `frontend/public/og-orden-servicio.png` (1200×630, unos 200 KB):
  - logo AELA, «Su orden de servicio en línea»;
  - un celular con el avance de la reparación (recibido → listo para retirar);
  - avisos de WhatsApp y del código QR.

  Es genérica, sin datos de ningún taller ni cliente. Su diseño está en `scripts/og-imagen/og-orden-servicio.html`.
- `scripts/og-imagen/generar.js` ahora genera las dos imágenes:
  - `node scripts/og-imagen/generar.js` genera todas;
  - `node scripts/og-imagen/generar.js og-orden-servicio` genera solo esa.

  `og-aela.png` se copia también a `frontend/public/`.
- `frontend/index.html`: etiquetas `og:` y `twitter:` generales del sistema, con la imagen `og-aela.png`. Antes no tenía ninguna.
- **`estado-orden.html`**:
  - lo genera `vite.config.js` en el build (plugin `aela-vista-previa-estado-orden`) a partir del `index.html` final;
  - es el mismo bundle, con el título «Estado de su orden de servicio técnico», su descripción y la imagen `og-orden-servicio.png`;
  - los textos están en `frontend/vistaPreviaEnlaces.js`.
- **`vercel.json`** (raíz y `frontend/`): `/estado-orden` y `/estado-orden/(.*)` se reescriben a `/estado-orden.html`, antes de la regla general. `estado-orden.html` se sirve sin caché.
- La URL de las imágenes es absoluta (`https://aela.corpsimtelec.com/...`), como exige WhatsApp. Sirve también para los enlaces de subdominios o con slug.
- La Ayuda menciona la vista previa en «Orden por WhatsApp».

## Pruebas

- `frontend/src/utils/vistaPreviaEnlaces.test.js` comprueba que:
  - el index tiene una imagen absoluta;
  - `estado-orden.html` cambia el título, la descripción y la imagen, y conserva el resto;
  - el PNG existe.

## Nota

WhatsApp guarda en caché la vista previa de cada enlace. Los enlaces nuevos ya salen con imagen; uno enviado antes puede seguir sin ella en ese chat.
