# 24-dic-2026 — Precio editable en la app, dashboard por usuario y revisión responsiva

## Pedido del usuario

1. En la app no se puede cambiar el precio de un producto al vender (en la web sí).
2. Algunos módulos de la web no se ven bien en el celular.
3. En el dashboard hay dos barras de «Accesos rápidos» (arriba y abajo): debe quedar una.
4. Los datos de venta del dashboard deben depender del usuario.

## Qué se hizo

### App móvil 1.2.5 — precio editable

- Componente nuevo `mobile/components/PrecioInput.tsx`: precio unitario con teclado decimal; acepta coma o punto («6,50», «1.234,5»), se aplica al terminar de escribir y, si el valor no sirve, vuelve al anterior. Solo cambia el precio de esa venta, no el del catálogo (igual que en el POS web).
- Se usa en el carrito del **POS**, de **Nueva factura** y del **Pedido del vendedor**. El backend ya guardaba el precio enviado en cada línea, así que no hubo que cambiarlo.
- Versión de la app: 1.2.5. El APK de pruebas lo compila el CI (`app-android`) al subir a main.

### Dashboard

- **Una sola barra de accesos rápidos**: la de arriba (QuickBar), que existe en todas las pantallas. Se quitó la sección del pie del dashboard. La barra del panel suma los accesos que solo estaban abajo (POS, Caja, Estadísticas) y respeta los módulos activos (campo nuevo `modulo` en QuickBar: p. ej. POS solo si `posHabilitado`).
- **Ventas según el usuario** (`GET /empresas/estadisticas`):
  - con permiso «Ver estadísticas» (admin, supervisor, contador o permiso extra) → ventas de toda la empresa, como antes;
  - el resto (cajero, facturador, operador…) → solo las facturas y notas de venta que esa persona emitió (`emisorId`). El panel muestra «Mis ventas de hoy / del mes» y la nota «solo lo que usted vendió»;
  - compras de hoy y del mes, solo con permiso de compras; ingresos del año y la alerta de tope RIMPE, solo con «Ver estadísticas»;
  - la respuesta incluye `alcanceVentas: 'empresa' | 'usuario'`. Pruebas en `backend/test/dashboardAlcanceVentas.test.js`.
- El cuadro «Módulos activos» solo lo ve quien puede configurarlos.

### Revisión responsiva (celular 390 px, tablet 768 px y 1024 px)

Se abrieron las 64 pantallas de la web con un navegador automático y datos ficticios, midiendo qué elementos se salían de la pantalla o quedaban cortados.

| Pantalla | Problema | Arreglo |
|---|---|---|
| Nueva compra | El formulario medía 1247 px en un celular de 390 px: la tabla de detalle (mín. 1200 px) estiraba el grid de la página | Columnas `minmax(0, 1fr)`: la tabla se desliza dentro de su caja |
| Nuevo empleado | Los `fieldset` no se encogen por defecto | Regla global `fieldset { min-width: 0 }` en `index.css` |
| Pagos especiales | Lista y detalle lado a lado también en el celular | Clases `th-split`: una columna bajo 900 px |
| Usuarios, Notas de venta | Tabla cortada (`overflow: hidden`) | `overflow-x: auto` |
| Ayuda | Tablas más anchas que la pantalla | Se deslizan de lado bajo 600 px |
| Todas (celular) | Franja vacía de ~50 px arriba; accesos rápidos en varias filas | La barra superior va en la fila del botón de menú, los accesos en una fila deslizable y «Ayuda» solo con ícono |
| Dashboard (celular) | Métricas en una columna, mucho scroll | Dos métricas por fila |

Después de los arreglos, la auditoría ya no encuentra desbordes a 768 px ni a 1024 px; en el celular solo quedan dos detalles menores (un botón ancho en Importar facturas históricas y unos píxeles en Nuevo empleado).

### POS para contador y asistente de contabilidad (app 1.2.6)

- Pedido del usuario: el POS también debe aparecer para contador y asistente de contabilidad (admin y supervisor ya lo tenían).
- Se agregaron a `pos.usar` y también a `notasVenta.gestionar`: el POS emite notas de venta y el servidor exige ese permiso; sin él, el contador vería el POS pero le daría error al cobrar con nota de venta. Cambio en `backend/utils/roles.js`, `frontend/src/utils/roles.js` y `mobile/utils/roles.ts`; prueba en `backend/test/rolesPos.test.js`.
- Roles que ven el POS: Administrador, Supervisor, Contador / Financiero, Asistente de Contabilidad, Facturador, Secretaria, Operador y Cajero. No lo ven: Mesero, Cocina, Agente Vendedor y Técnico (salvo que se les dé el permiso extra «Usar POS» en Usuarios).

## Para el usuario

- Instalar el APK 1.2.5 (enlace de pruebas de siempre) y probar en el POS: tocar el precio de una línea, cambiarlo y cobrar.
- Entrar a la web con un usuario cajero y confirmar que el panel muestra solo sus ventas.

## Pendiente / ideas para seguir subiendo de nivel

- **Control del precio al vender — decisión del usuario (24-dic): se deja libre por ahora.** Cualquiera que vende puede cambiar el precio de la línea, en la web y en la app. Si un cliente pide controlarlo, agregar un permiso «Cambiar precio al vender» (p. ej. solo supervisor, o con descuento máximo) en web, app y backend.
- Auditoría responsiva con datos reales de cada módulo (las listas vacías no muestran todos los casos).
