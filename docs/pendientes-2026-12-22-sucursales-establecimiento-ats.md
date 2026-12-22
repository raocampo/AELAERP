# 22-dic-2026 — Facturar desde sucursales u otro establecimiento

## 1. Pregunta del usuario
«¿Cómo funciona facturar con sucursales o con otro establecimiento? ¿Falta algo por habilitar?»
Después de la revisión, el usuario aprobó: «Sí, corrige la dirección del establecimiento y el numEstabRuc».

## 2. Cómo funciona hoy
- **Estructura:** Sucursales (establecimiento 001, 002… con dirección) → puntos de emisión (001, 002…, cada uno con su secuencial) → cajas.
- **Elegir desde dónde se emite:**
  - En el POS, la factura y la guía de remisión, el `SelectorPuntoVenta` toma el establecimiento y el punto de la caja abierta.
  - La clave de acceso y el número (002-001-000000007) usan ese establecimiento y ese punto.
- **Notas de crédito:** heredan el establecimiento y el punto de la factura que afectan (correcto).
- **ATS:** el bloque `ventasEstablecimiento` ya separa las ventas por código de establecimiento.
- **Requisito del SRI:** antes de emitir desde un establecimiento nuevo, ese establecimiento debe estar abierto en el RUC.

## 3. Lo que se corrigió (2026-12-22)
1. **estab y ptoEmi dentro del XML (error encontrado durante la revisión).**
   - El problema: la clave de acceso y el número usaban el punto elegido, pero `<estab>` y `<ptoEmi>` del XML salían con los valores de `configuracion_sri`. Un documento 002-001 llevaba `<estab>001</estab>`, y eso no cuadra con la clave de acceso.
   - Ahora los 6 tipos de comprobante (factura, nota de crédito, nota de débito, retención, liquidación de compra y guía de remisión, en 9 puntos del código) generan el XML con `configEmision(config, { empresaId, establecimiento, puntoEmision })`.
2. **Dirección del establecimiento.**
   - `<dirEstablecimiento>` del XML sale de `sucursales.direccion` del establecimiento que emite.
   - «Dir. Sucursal» del RIDE de la factura y de la liquidación también sale de ahí.
   - Casos especiales:
     - si la sucursal no tiene dirección y es el establecimiento de la configuración, se usa la dirección de la configuración;
     - si es otro establecimiento, se omite la dirección y no se imprime la de la matriz por error;
     - si la consulta falla, la emisión no se detiene.
3. **ATS `numEstabRuc`.**
   - La ficha técnica del ATS lo define como el «Número de Establecimientos del sujeto pasivo inscritos en el RUC». Es un conteo de 3 dígitos, no un código.
   - Antes enviaba el código del establecimiento de la configuración, casi siempre «001».
   - Ahora envía el mayor de estos valores:
     - las sucursales activas;
     - los establecimientos distintos con ventas en el período;
     - 1.
   - Ejemplo: con 001 y 002 activos, envía «002».

### Archivos
- Nuevo: `backend/utils/establecimientoEmision.js` (`configEmision`, `direccionDeEstablecimiento`, `numeroEstablecimientos`).
- `backend/routes/facturas.js`, `notasDebito.js`, `retenciones.js`, `liquidacionesCompra.js`, `guiasRemision.js` (XML).
- `backend/utils/sri.js` (RIDE de factura y liquidación).
- `backend/routes/ats.js` (`numEstabRuc`).
- Pruebas: `backend/test/establecimientoEmision.test.js` (4). La suite del backend da 473/473.

## 4. Segunda parte: sucursales completas para todos los giros (comercio, restaurante, tecnología…)

El usuario pidió: «sigue con lo que indicas para que todo quede funcional con el módulo de sucursales; debe aplicar a todos los comercios, restaurantes, tecnología, etc.».

### 4.1 Desde qué punto se emite cada documento
- Nuevo `resolverPuntoEmision()` en `backend/utils/establecimientoEmision.js`. Lo usan todos los comprobantes: factura, nota de venta, nota de débito, retención, liquidación de compra y guía de remisión.
- **Orden para decidir el punto:**
  1. El que viene en el pedido: el selector «Caja:» o «Emitir desde:».
  2. Con el módulo de sucursales activo, el de la caja del navegador (cabecera `X-Caja-Id`, que la web ya envía en cada petición).
  3. El de la configuración SRI. Cubre empresas sin sucursales, la app móvil y las integraciones.
- **Qué cubre el paso 2:**
  - El trade-in de Equipos emite su liquidación desde la sucursal donde se trabaja.
  - El taller y el restaurante cobran por el POS, que ya enviaba la caja.
- **Validación:**
  - Con sucursales activas, una ND, retención, liquidación o guía pedida para un punto que no está registrado, o que está inactivo, se rechaza con un mensaje claro.
  - La factura y la nota de venta no se validan, porque el POS puede reenviar ventas guardadas sin conexión.
- **Guías de remisión:**
  - El servidor ponía «001-001» fijo cuando no llegaba punto, aunque la configuración dijera otro. Ahora usa la regla de arriba.
  - El formulario ya no envía «001» por defecto.

### 4.2 Selector en los formularios
- Se agregó «Emitir desde:» (el mismo `SelectorPuntoVenta`) en:
  - nota de débito;
  - retención;
  - liquidación de compra;
  - nota de venta (solo al emitir; al editar no cambia el número).
- Solo aparece con el módulo de sucursales activo y más de una caja.

### 4.3 Notas de venta: secuencial por punto de emisión
- Antes, el contador era uno solo para toda la empresa: la 002-001 saltaba números que había usado la 001-001.
- Ahora cada punto tiene su propio contador y respeta el «secuencial inicial de nota de venta» de cada punto.
- La migración `20261230000000_notas_venta_secuencial_por_punto` cambia el índice único a (empresa, establecimiento, punto, secuencial):
  - las notas existentes ya cumplen la regla, así que no se modifica ninguna fila;
  - es idempotente y la repite `applySchemaFixes`.

### 4.4 Restaurante: menú digital con fotos (QR)
- **Hallazgo:** el menú existía, pero estaba escondido. Se armaba dentro del formulario de cada producto, en la sección «Menú Digital (QR)», que solo aparece con el módulo de restaurante activo. No había una pantalla propia.
- **Nueva pantalla Restaurante → Menú digital (QR)** (`/restaurante/menu`; permisos `mesas.administrar` o `productos.gestionar`):
  - pasos de uso (1. crear el plato en Productos, 2. activarlo aquí, 3. imprimir el QR);
  - resumen de platos, categorías y fotos;
  - pestañas «En el menú» y «Todos los productos», buscador y filtro por categoría;
  - una tarjeta por plato con:
    - foto (agregar, cambiar, quitar);
    - interruptor «En el menú»;
    - categoría (sugiere las existentes), orden y descripción;
    - «Guardar» y «Descartar» cuando hay cambios;
  - botones «+ Crear plato nuevo» (va a Productos) y «Código QR y enlace».
- **Ventana del QR:** se movió a `ModalMenuQR.jsx` y se usa en Mesas y en Menú digital. Se agregó el botón «Ver menú». En Mesas hay un botón «🍲 Editar menú».
- **Fotos:**
  - se reducen en el navegador a 800 px en JPEG, con un peso de unos 60–120 KB (`frontend/src/utils/imagenMenu.js`);
  - aplica también al formulario de productos;
  - el servidor rechaza formatos que no sean JPG, PNG o WebP y fotos de más de 1 MB (`backend/utils/menuDigital.js`).
- **Backend:**
  - `GET /api/mesas/menu/platos` y `PUT /api/mesas/menu/platos/:id`. El PUT solo cambia campos del menú y queda en la auditoría.
- **Corrección:** el menú público mostraba el precio **sin IVA**. Ahora muestra el precio al consumidor con IVA incluido, y el pie dice «IVA incluido».

### 4.5 Pruebas
- Backend 481/481. Nuevas:
  - `establecimientoEmision.test.js` (8);
  - `menuDigital.test.js` (4).
- Frontend: 84/84, eslint limpio, build correcto. Nueva: `imagenMenu.test.js`.
- Revisión visual de la pantalla Menú digital en escritorio y celular, con datos simulados.

## 5. Tercera parte: caja en la app móvil y menú por local

El usuario pidió: «agrega el selector de caja a la app móvil, y realiza lo que indicas con los menús».

### 5.1 App móvil: caja de este equipo (versión 1.2.0)
- **Nuevo `mobile/utils/cajaActiva.ts`:** la caja elegida se guarda en el equipo (SecureStore). No se borra al cerrar sesión, porque es una preferencia del celular o la terminal.
- **Cabecera `X-Caja-Id`:** `services/api.ts` la envía en cada petición, igual que la web. Con ella el servidor:
  - numera con el punto de esa caja;
  - registra el cobro en la caja diaria de esa caja.
- **Nuevo componente `components/SelectorCaja.tsx`.** Solo aparece con el módulo de sucursales activo. Está en tres lugares:
  - **Configuración → «Sucursal y caja»:** elegir la caja del equipo. Con una sola caja, solo se muestra cuál es.
  - **Cobro del POS:** «Cobrar en …», para cambiar de caja en el momento. Envía también `establecimiento` y `puntoEmision` en la factura y la nota de venta.
  - **Nueva factura:** igual que en el cobro del POS.
- **Restaurante en la app:** el equipo ve las mesas del local de su caja y las que no tienen local. La barra «Local: … / Ver todos» permite ver todas.
- **Sin conexión:** se usa la caja guardada. El servidor la valida y, si no sirve, emite con la configuración.
- **Publicación:** el APK se compila y publica solo con el workflow `app-android` al subir los cambios.

### 5.2 Restaurante con varios locales (menú por local)
- **Migración `20261231000000_menu_por_local`:**
  - `productos_servicios.sucursalesMenu` (lista de locales; vacío = todos);
  - `restaurante_mesas.sucursalId` (local de la mesa; vacío = sin local);
  - el nombre de la mesa pasa a ser único por local, así cada local puede tener su «Mesa 1» (índice con `COALESCE`);
  - es idempotente y está en `applySchemaFixes`.
- **Menú digital:**
  - con más de un local, cada plato muestra los locales donde sale (botones Costa, Sierra…);
  - desmarcar un local quita el plato del menú de ese local;
  - no se puede dejar un plato sin ningún local: para ocultarlo se usa el interruptor;
  - si quedan todos marcados, se guarda como «todos», así que incluye también los locales que se abran después;
  - el filtro «Menú de …» muestra cómo queda el menú de cada local.
- **Mesas:**
  - filtro por local, recordado en el navegador;
  - al crear o editar una mesa se elige su local;
  - con «Todos los locales» cada tarjeta muestra su local.
- **QR:**
  - el de una mesa abre el menú de su local;
  - el QR general permite elegir «Menú de: Todos los locales / Costa / …» (`?local=<id>`).
- **Menú público:** muestra el nombre y la dirección del local. Un local inválido, o el módulo de sucursales apagado, muestra el menú general completo.
- **API:**
  - nuevo `GET /api/mesas/locales`;
  - `GET /api/mesas/menu/platos` devuelve también `locales`;
  - `PUT /api/mesas/menu/platos/:id` acepta `sucursalesMenu` y valida que los locales sean de la empresa;
  - mesas con `sucursalId`, con aviso si el nombre se repite en ese local.
- **Corrección de paso:** en el mapa de mesas, con el sistema en modo oscuro, los nombres de las mesas y los totales salían en blanco sobre fondo claro y no se leían.

### 5.3 Pruebas
- Backend 485/485. Nuevas, en `menuDigital.test.js`:
  - reglas de locales;
  - menú público por `?local`;
  - QR de la mesa abre el menú de su local;
  - local inválido o módulo apagado muestran el menú general.
- Frontend 89/89 (nueva: `menuLocales.test.js`), eslint limpio, build correcto.
- App: TypeScript sin errores (`tsc --noEmit`).
- Revisión visual con dos locales simulados:
  - Menú digital;
  - mapa de mesas (3 mesas en total; 2 en el local «Sierra», incluida la mesa sin local);
  - menú público del local «Costa».

## 6. Lo que sigue pendiente
- **Precio distinto por local:** hoy el precio es el mismo en todos los locales. Si se necesita, analizar precios por local.
- **Puntos no registrados:** `siguienteSecuencialFacturaAtomico` crea el punto de emisión si no existe (por las ventas sin conexión). Conviene registrar siempre los puntos en Sucursales con su secuencial inicial.
- **Datos de la sucursal:** registrar en cada sucursal la dirección exacta que figura en el RUC.
- **Pruebas del usuario:**
  - Emitir en el ambiente de pruebas desde una caja del establecimiento 002 una factura, una nota de venta, una retención y una guía. Revisar el número, el XML y el RIDE.
  - **App 1.2.0:**
    - instalar el APK nuevo;
    - en Configuración → «Sucursal y caja» elegir la caja;
    - cobrar en el POS y revisar el número (002-001-…) y la caja diaria de esa caja.
  - **Restaurante:**
    - asignar el local a cada mesa;
    - desmarcar en Menú digital los platos que no se ofrecen en un local;
    - imprimir el QR de una mesa y abrirlo desde otro teléfono.
