# IMEI de las compras del buzón y bajas de inventario por unidad (2026-12-18)

Pedido: "Implementa los pendientes del buzón y las bajas por unidad" (pendientes de
`pendientes-2026-12-18-fase1-imei-compras-ventas.md` §5).

## 1. IMEI de las compras del buzón del SRI

**Problema encontrado.** El buzón crea la compra directamente (`origenRegistro = BUZON_SRI`).
Sus líneas muchas veces quedan **sin `productoId`**: solo traen el código del proveedor, o se
importaron sin "registrar inventario". Por eso el botón "IMEI" del detalle de la compra no
aparecía, y `registrarSeriesCompra` creaba la unidad sin producto, de modo que no se podía vender.

**Solución** (`backend/utils/equiposInventario.js`, nuevo):
- **El servidor resuelve el producto de la línea** con `productoDeLinea`, que usa
  `buscarProductoCoincidente`, el mismo de la integración al inventario. Orden de búsqueda:
  `productoId` → código principal → código auxiliar → alias de `codigos_compra_alternos`.
  - Si no encuentra producto, da un error claro: "asigne primero el producto en Ítems por revisar".
  - Nunca se acepta un producto enviado por el cliente.
- **Conteo de unidades por línea:** `registrarSeriesCompra` cuenta **todas** las unidades de la
  línea, también las dadas de baja del inventario. La compra no se anuló, así que esas unidades
  sí llegaron y no se pueden volver a registrar.
- **`GET /api/equipos/compras-pendientes?dias=365&origen=BUZON_SRI`:**
  - lista las compras no anuladas del último año con líneas de equipos a las que les faltan IMEI;
  - el catálogo de productos con serie se carga en memoria, sin una consulta por línea;
  - revisa como máximo las 1500 compras más recientes.
- **`GET /api/equipos/compra/:id`** ahora también devuelve `lineas`: unidades, registradas y
  faltantes por línea, con el producto reconocido.
- **Permisos:** quien gestiona compras (`compras.gestionar`) también puede registrar los IMEI de
  una compra (`/compra/:id`, `/compras-pendientes`, `/ingreso-compra`).
- **`POST /api/compras/pendientes/:id/asignar`** devuelve `equipos: { compraId, lineaIndex }`
  cuando el producto asignado se vende con IMEI.

**Frontend:**
- `Equipos/ComprasPendientesImei.jsx`: lista por compra y línea, con un filtro "solo buzón" y el
  botón *Registrar IMEI*.
- `RegistrarSeriesCompraLinea` (en `RegistrarSeriesCompra.jsx`): abre el registro con solo la
  compra y la línea.
- `Equipos/useImeiPendientes.js`: hook que cuenta las unidades faltantes.
- Avisos con el botón *Registrar IMEI*:
  - en **Equipos (IMEI / serie)**, para todas las compras;
  - en el **Buzón SRI**, solo para las compras del buzón; se recalcula después de cada importación.
- **Ítems por revisar** (`ObsequiosPendientes.jsx`): al asignar un producto con IMEI se abre la
  ventana de registro de esa línea.
- **Detalle de compra:** el botón *IMEI x/N* aparece también en las líneas sin producto enlazado
  que el servidor reconoce.

## 2. Bajas de inventario por unidad

**Base de datos:**
- Migración `20261221000000_bajas_items_series`, idempotente y registrada en `applySchemaFixes`.
- Agrega `bajas_inventario_items.series JSONB` con el formato `[{ equipoId, identificador }]`.

**Backend:**
- **Validación antes de la baja** (`prepararBajaSeries`, módulo Equipos activo y producto con
  `controlSerie`):
  - las unidades (`item.equipos`) deben ser de la empresa (stock propio), de ese producto y estar
    EN_STOCK;
  - la cantidad debe ser entera e igual al número de unidades marcadas;
  - **excepción:** la parte del stock que no tiene IMEI registrado (stock anterior al módulo)
    puede salir sin marcar, pero nunca más que esa diferencia.
- **Al registrar la baja** (`aplicarBajaSeries`, dentro de la transacción):
  - un UPDATE condicional pasa las unidades a BAJA, así nadie las vende al mismo tiempo;
  - se crea el evento `BAJA` con `documentoTipo = 'BAJA_INVENTARIO'`;
  - **los IMEI no se liberan**: el equipo existe y puede volver.
- **Al anular la baja** (`revertirBajaSeries`): las unidades que siguen de BAJA vuelven a
  EN_STOCK, con el evento `BAJA_ANULADA`.
- **Endpoints de bajas:**
  - nuevo `GET /api/inventario/bajas/unidades/:productoId`: unidades en stock y cuántas no tienen IMEI;
  - `/opciones` informa `equipos`;
  - `/productos` informa `controlSerie`.
- **Errores:** `errorCliente` respeta el estado 4xx de los errores del módulo Equipos.
- **Acta en PDF:** los IMEI van debajo de cada producto.
- **Ficha del equipo:** *Cambiar estado → Baja* de una unidad EN_STOCK de un producto
  inventariable (con inventario activo) ahora se bloquea y remite a Bajas de inventario. Antes
  cambiaba el estado sin tocar el stock y descuadraba.

**Frontend:**
- `Inventario/BajasInventario.jsx`: bajo cada producto con IMEI hay una fila con sus unidades
  como casillas, con búsqueda y lector (Enter = marcar).
  - La cantidad sigue a las unidades marcadas y se valida antes de enviar.
  - El detalle de la baja muestra los IMEI.
- `FichaEquipo.jsx`: el historial muestra "Baja de inventario BAJ-…" y la causa.
- `equiposUtils.js`: nuevo evento `BAJA_ANULADA`.

## 3. Pruebas
- `test/equiposVenta.test.js`, 4 pruebas nuevas:
  - compra del buzón con línea sin producto, resuelta por código y por alias; pendientes; línea desconocida;
  - sin productos con IMEI no hay nada pendiente;
  - baja por unidad: validaciones, stock sin IMEI, aplicar, doble baja bloqueada, anulación parcial, módulo apagado;
  - una unidad dada de baja sigue contando en su línea de compra.
- Resultados:
  - backend 385/385;
  - frontend vitest 49/49;
  - `vite build` correcto;
  - eslint sin errores.

## 4. Pendiente
- Si parte del stock de un producto con IMEI nunca se registró, el cuadre de Equipos lo sigue
  mostrando. Se registra con el botón 📱 de Productos.
- Las bajas anteriores a este cambio no tienen IMEI (columna vacía).
- ~~Fases 4 (trade-in) y 5 siguen sin autorizar.~~ Implementadas el 2026-12-18 y el 2026-12-19 (ver `pendientes-2026-12-19-cierre-sesion.md`).
