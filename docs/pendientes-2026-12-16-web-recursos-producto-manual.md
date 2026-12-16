# Página web (WhatsApp, Recursos, Prueba gratis) y productos desde líneas manuales — 2026-12-16

## 1. Producto escrito a mano en una venta no se guardaba (corregido)

**Problema reportado:** al vender un producto escrito a mano, no se creaba
en el catálogo y había que volver a escribirlo en cada venta.

**Causa:** la función "Añadir al catálogo" (commit `220757d`, del 1-sep-2026)
se aprobó para POS, Factura y Nota de Venta, pero se construyó a medias:

- Solo el **POS** tenía la casilla. **Nueva factura** y **Nota de venta** no
  enviaban la marca `crearEnCatalogo`, así que esas líneas nunca se guardaban.
- En el POS la casilla venía **desmarcada** por defecto, y si la línea no
  tenía código, la venta se bloqueaba con un error.
- El backend solo creaba el producto si el **módulo de inventario** estaba
  encendido (`aplicarMovimientosVentaDesdeDetalles` salía antes de crearlo).

**Corrección:**

- POS, Nueva factura y Nota de venta: toda línea agregada a mano trae
  marcada la casilla **"Añadir al catálogo"**. Se puede desmarcar para un
  cobro de una sola vez, como un flete.
- Sin código, AELA genera uno legible a partir de la descripción, por
  ejemplo `PINBLA-1A2B` (`frontend/src/utils/productoManual.js`). En el
  POS se muestra en el carrito antes de cobrar.
- Backend (`utils/inventario.js`): el producto se crea siempre que la línea
  venga marcada. Con inventario encendido queda **inventariable** y la venta
  descuenta su stock; con inventario apagado se guarda solo en el catálogo.
  Si el código ya existe, no se duplica.
- Ayuda interna del sistema: se agregó una explicación en "Inventario".

**Verificación:**

- Prueba contra PostgreSQL con una nota de venta: 9/9.
  - Con inventario apagado y encendido: la línea marcada se crea como
    producto, con su nombre y precio.
  - `inventariable` coincide con la configuración.
  - La línea sin marcar no se crea.
  - Con inventario, la venta descuenta 2 unidades.
- Frontend: 36/36 pruebas, con 2 nuevas del código automático.

## 2. Página web (landing)

- **Botón de WhatsApp flotante** (`landing/whatsapp.js`) en todas las
  páginas, incluida la de registro.
  - Muestra el aviso "¿Necesitas ayuda? Escríbenos por WhatsApp", que se
    puede cerrar.
  - En celular aparece solo el botón.
  - El botón "volver arriba" se movió para no taparlo.
- **Número de WhatsApp corregido** en toda la página: estaba como
  `5930978893520` (con el 0 del celular después del código de país), y así
  WhatsApp no reconoce el número. Ahora es `593978893520`.
- **Menú "Recursos" desplegable** en el menú principal de la portada, las
  herramientas y las guías:
  - Herramientas SRI gratis: RUC, comprobante por clave de acceso, XML a
    PDF y calculadora de retenciones.
  - Guías de uso del sistema y la guía de anulación.
  - En escritorio se abre al pasar el mouse o al hacer clic, y se cierra al
    hacer clic afuera o con Esc. En celular aparece como la sección
    "Recursos" del menú.
- **Página de guías** `landing/guias.html`:
  1. Primeros pasos: SRI y firma electrónica.
  2. Emitir la primera factura.
  3. Productos y catálogo, incluida la opción "Añadir al catálogo".
  4. POS y caja diaria.
  5. Vender sin internet.
  6. ATS y declaraciones.
  7. Enlace a la guía de anulación.

  Los nombres de menús y botones coinciden con los del sistema
  (Configuración → Config SRI, Ventas → Facturas, "Firmar y enviar", etc.).
- **"Solicitar Demo" → "Prueba gratis"**: el botón del menú (escritorio y
  celular) y el del pie llevan a `registro.html?plan=pro` (15 días con
  acceso completo). El segundo botón de la portada dice "Prueba 15 días
  gratis". El formulario de contacto se mantiene.

## 3. Ayuda interna del sistema

La sección de anulación de la ayuda (`AyudaSistema.jsx`) estaba
desactualizada respecto de lo corregido el 15-dic:

- decía que en la anulación en línea el cliente tiene 5 días para
  aceptarla (no aplica a facturas);
- presentaba "Anular factura" siempre como nota de crédito.

Ahora explica las dos vías, cómo confirmar en AELA la anulación hecha en el
SRI y los nuevos estados ("Anulada con NC", "Anular en el SRI" y "Anulada
en el SRI").

## Verificación general

- Backend: 300/300. Frontend: 36/36, lint sin advertencias y build
  correcto.
- Landing revisada con capturas en Chrome:
  - menú Recursos abierto, y cerrado al hacer clic afuera;
  - enlace de WhatsApp correcto;
  - botón "Prueba gratis";
  - página de guías;
  - menú en celular;
  - sin errores de consola.
