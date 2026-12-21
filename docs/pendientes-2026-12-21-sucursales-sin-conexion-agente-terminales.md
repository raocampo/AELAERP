# 2026-12-21 — Agente .exe, modo sin conexión, sucursales y terminales

## Pedido

Seguir con lo sugerido en el cierre del 20 de diciembre:

1. Agente de impresión como `.exe`.
2. Modo sin conexión en Compras y Caja.
3. Sucursales, fases 2 a 4.
4. App en terminales Sunmi, Zebra y PAX.

Antes de empezar se quitó una importación sin usar y se anotó que el CI del 20 quedó en verde (`875e428`).

## 1. Agente de impresión como `.exe` (Windows)

**Antes:** había que instalar Node.js, descargar dos archivos y ejecutar un comando.

**Ahora:** basta con un solo programa, `aela-agente-impresion.exe`. Lleva Node adentro gracias a la función *single executable application* de Node.

- **Primer uso:**
  - se abre con doble clic y pide la clave (se acepta la clave sola o el comando completo pegado);
  - la guarda en `aela-agente-config.json`, junto al `.exe`;
  - pregunta si debe **arrancar solo con Windows**. Si se responde que sí, crea `AELA Agente de impresion.cmd` en la carpeta Inicio del usuario. Se quita con `--quitar-inicio`.
- **Errores:** si la clave fue revocada o falta, el programa explica qué hacer y espera Enter antes de cerrar, para que el mensaje se pueda leer.
- **Opciones nuevas:** `--version`, `--inicio-windows` y `--quitar-inicio`. El agente pasa a la versión 1.1.0.
- **Armado:** `node scripts/agente-impresion/construir-exe.js [carpeta]`, en Windows. Deja el `.exe` en `dist-agente/`, que está en `.gitignore`.
- **Publicación automática:** `.github/workflows/agente-impresion.yml`.
  - Se ejecuta en `windows-latest` con Node 22 cada vez que cambia el agente, o a mano.
  - Prueba que `--version` coincida con la versión del script y que, sin clave, el programa termine con error.
  - Sube el `.exe` a la versión **`agente-impresion`** del repositorio.
  - Enlace fijo de descarga: `https://github.com/raocampo/AELAERP/releases/download/agente-impresion/aela-agente-impresion.exe`.
- **Pantalla** Config Sistema → Impresión y kiosko → recuadro «Agente de impresión» (solo aparece si la impresora térmica está en modo **Red (IP fija)** o si la impresora de cocina está activa):
  - los pasos ahora son descargar el `.exe`, copiar la clave y abrirlo;
  - el botón copia **solo la clave**;
  - el comando con Node queda como alternativa para Mac o Linux.

  La Ayuda se actualizó igual. El `.bat` anterior sigue disponible para quienes ya lo usan.
- **Firma digital:** el `.exe` no está firmado, así que Windows SmartScreen puede advertir «Windows protegió su PC». Se continúa con *Más información → Ejecutar de todas formas*, como lo explican la pantalla y la Ayuda. Firmarlo requiere un certificado de firma de código, que es pagado.
- **Pruebas:**
  - el `.exe` se armó en este equipo (86 MB) y se probó contra un servidor simulado: versión, aviso sin clave, configuración guardada junto al `.exe`, cabecera del tenant y detención con clave revocada;
  - en `backend/test/agenteImpresion.test.js` hay pruebas de `extraerClave` y del archivo de inicio con Windows.

## 2. Sucursales, fase 2: caja diaria por caja física

Se adelantó al modo sin conexión porque reescribe las mismas rutas y la misma pantalla de Caja. Así el modo sin conexión de Caja ya nace funcionando con varias cajas.

**Antes:** una sola caja diaria por empresa y día (`@@unique([empresaId, fechaOperacion])`). Si dos cajas vendían el mismo día, compartían la caja.

**Ahora:** con el módulo de sucursales activo, cada **caja física** (tabla `cajas`) tiene su propia caja diaria. Con el módulo apagado no cambia nada: `cajaFisicaId` queda en NULL y hay una sola caja por día.

- **Migración** `20261228000000_caja_diaria_por_caja`:
  - agrega `cajas_diarias.cajaFisicaId` (FK a `cajas`);
  - cambia el índice único por dos **índices únicos parciales**: uno para la caja general (`cajaFisicaId` NULL) y otro por caja física y fecha.

  Es idempotente y está en `applySchemaFixes`. Se probó en un PostgreSQL 17 real, aplicada dos veces sin advertencias.
- **Cómo sabe el servidor qué caja usar:**
  - cada navegador envía su caja en la cabecera **`X-Caja-Id`**, que agrega `headersConTenant` desde `localStorage.aela_caja_activa`, la misma que guarda el selector «Caja:»;
  - `utils/contextoCaja.js` la guarda en un AsyncLocalStorage y `registrarMovimientoCaja` la usa sola. Así las facturas, las notas de venta, las compras, los anticipos, el vendedor y el buzón registran en la caja correcta sin cambiar cada ruta;
  - el servidor comprueba que la caja exista, esté activa y sea de la empresa. Si no, usa la primera caja activa.
  - El selector ahora también guarda la caja inicial, para que la cabecera se envíe siempre.
- **CORS:** `X-Caja-Id` se agregó a las cabeceras permitidas. Por eso esta fase se publicó en **dos pasos**: primero el backend (`79790fc`, verificado con una petición de prueba de CORS) y después el frontend. De lo contrario, el navegador habría bloqueado todas las peticiones mientras se publicaba.
- **Rutas:**
  - `GET /api/caja/tablero?fecha=` devuelve todas las cajas del día con su resumen. Incluye las cajas físicas que aún no tienen movimientos, sin crearlas, y los totales;
  - apertura, movimientos, resumen y cierre aceptan `cajaFisicaId`, y el cierre acepta también `cajaDiariaId`, para cerrar desde el tablero otra caja o la caja general de la mañana;
  - el historial muestra la caja.
- **Dashboard:** suma todas las cajas abiertas del día. El nombre muestra «N cajas abiertas» cuando hay más de una.
- **Pantalla Caja Diaria:**
  - selector «Caja:» junto a la fecha y el nombre de la caja en el título;
  - pestaña **Todas las cajas**: ventas y efectivo esperado del total, abiertas y cerradas, y por caja su estado, quién abrió, ventas, esperado, diferencia y botón **Cerrar**;
  - columna Caja en el historial.

  Se revisó con capturas sobre un servidor simulado; todas las peticiones llevaban `X-Caja-Id`.
- **Caso cubierto:** si se activa el módulo a mitad del día, las ventas de la mañana quedan en la «Caja General» de ese día. Esa caja aparece en el tablero y se cierra por su id.
- **Pruebas:**
  - `test/cajaPorCajaFisica.test.js` (7): módulo apagado, una caja por caja física, cabecera inválida, `cajaFisicaId` explícito, choque de dos ventas simultáneas, tablero y lectura de la cabecera;
  - prueba de integración nueva contra PostgreSQL: dos cajas, apertura de cada una, movimiento, resumen, tablero, cierre de otra caja y de la caja general, y el índice único parcial (P2002).

**No cambia:**
- la numeración SRI, que ya era por punto de emisión desde julio;
- la app móvil, que no envía `X-Caja-Id` y por eso registra en la primera caja activa.

## 3. Modo sin conexión en Compras y Caja Diaria

Antes solo el POS (facturas y notas de venta) funcionaba sin internet. Al revisar la cola aparecieron además fallas que afectaban también al POS.

**Arreglos en la cola (`utils/syncQueue.js`, `utils/offlineDB.js`, `utils/offlineUtils.js`):**
- **Sesión vencida:** la cola reenviaba con el token guardado al encolar. Si vencía mientras no había internet, todo daba 401 para siempre.
  - Ahora reenvía con la sesión **actual**, pero con la empresa (`X-Tenant-Slug`) y la caja (`X-Caja-Id`) de cuando se registró.
  - Ante un 401 se detiene, avisa y vuelve a intentar al iniciar sesión (Layout llama a `procesarCola` al montar).
- **Errores invisibles:** si el servidor rechazaba una operación, solo se contaba un intento. Ahora:
  - se guarda el motivo;
  - un 4xx (salvo 401, 408 y 429) queda «fallida» de inmediato, porque reintentarlo no lo arregla; un 5xx se reintenta hasta 5 veces;
  - se emite `aela:sync-item-error` y el Layout muestra un aviso.
- **Panel «Pendientes sin conexión»** (`Layout/ColaSinConexion.jsx`):
  - se abre desde el aviso con el botón «Ver» o «Revisar»;
  - lista cada operación con su estado y motivo;
  - las rechazadas tienen **Reintentar** y **Descartar**.
  - Los avisos separan pendientes de rechazadas y ya no dicen «venta(s)».
- Nueva función `guardarParaSincronizar()`: encola sin volver a intentar el envío, para cuando axios ya falló por red. `esErrorDeRed()` distingue la falta de red (incluido el 503 «Offline» del service worker) de un error del servidor.

**Caja Diaria:**
- Guarda en el equipo el resumen de cada caja y fecha durante 7 días. Sin conexión lo muestra con un aviso amarillo.
- La **apertura** y los **movimientos manuales** se guardan en el equipo y se listan como pendientes en un aviso azul. Al sincronizar, la pantalla se recarga.
- El **cierre** pide conexión con un mensaje claro, porque el servidor suma las ventas del día.
- Backend `POST /caja/movimientos`:
  - acepta `idempotencyKey` y lo guarda en `metadata`;
  - si llega repetido, devuelve el mismo movimiento con `200` y `yaExistia: true`, buscando con un filtro JSON de Prisma;
  - la web lo envía siempre, con o sin conexión.
- `POST /caja/apertura` repetida responde **409** (antes 400), y la cola la da por hecha.

**Compras:**
- Con internet, `utils/catalogosOffline.js` guarda **proveedores y productos activos** (hasta 5000 de cada uno) por empresa durante 7 días, y como mucho los descarga una vez por hora.
- Sin conexión, la búsqueda de proveedor, el escáner o código de producto y la cédula/RUC usan esa copia. La búsqueda ignora tildes, exige todas las palabras y pone el código exacto primero.
- Al guardar sin conexión, la compra queda en el equipo. La pantalla de éxito dice «Compra guardada sin conexión» y explica que inventario, productos y caja se actualizan al sincronizar.
  - Si llega dos veces, el servidor responde 409 (mismo proveedor y número) y la cola la da por enviada.
- Leer el XML, consultar la autorización o buscar un RUC nuevo en el SRI dicen que necesitan conexión.

**Limpieza:**
- Se eliminó `backend/routes/sync.js` (`/api/sync/flush` y `/estado`). Nadie lo llamaba: ni la web, ni el celular, ni el service worker.
- Además creaba registros con campos del body sin validar: un riesgo para la integridad de los datos.

**Pruebas:**
- `offlineUtils.test.js` (7): búsqueda sin tildes, error de red frente a error del servidor, errores definitivos, cabeceras de reenvío y caché por empresa.
- Integración contra PostgreSQL: apertura repetida devuelve 409 y el movimiento con la misma llave se guarda una sola vez.
- Revisado con capturas: caja sin conexión con datos guardados, movimiento encolado con su llave y `X-Caja-Id`, y panel de pendientes y rechazadas.

**Límites:**
- Lo pendiente vive en **ese** navegador: si se borran los datos del navegador antes de sincronizar, se pierde. La Ayuda lo advierte.
- La app móvil no usa esta cola.

## 4. Sucursales, fase 3: stock por sucursal

**Modelo (migración `20261229000000_stock_por_sucursal`, sin mover datos):**
- `productos_servicios.stockActual` sigue siendo el **total** de la empresa. Ninguna pantalla ni reporte existente cambia.
- La tabla nueva `stock_sucursal` (producto, sucursal, cantidad) guarda el stock de cada sucursal **que no es la Matriz**.
- La Matriz tiene **el resto**: el total menos la suma de las demás. Por eso:
  - el stock que ya existía queda en la Matriz sin migrar nada;
  - los movimientos sin sucursal (app móvil, tareas internas) van a la Matriz;
  - el total nunca se descuadra.
  - Esto funciona porque la Matriz no se puede cambiar ni desactivar.
- `movimientos_inventario.sucursalId` registra dónde ocurrió cada movimiento.
- Si la empresa no tenía una sucursal marcada como Matriz (empresas antiguas), se marca la del establecimiento de la configuración SRI o se crea, igual que hace Puntos de emisión. Así una sucursal recién creada nunca queda como principal. La prueba de integración encontró este caso.

**Lógica, toda en `aplicarMovimientoInventario` (`utils/stockSucursal.js`):**
- La sucursal sale de la caja física del request (`X-Caja-Id` → caja → punto de emisión → sucursal), igual que la caja diaria de la fase 2. Ventas, compras, Buzón SRI, taller, equipos, bajas e importación quedan cubiertos sin tocar cada ruta.
- Los tipos `ANULACION_*` y `DEVOLUCION_*` vuelven a la sucursal del movimiento original (misma referencia y producto), aunque se anule desde otra caja.
- Con «no permitir stock negativo», se controla el stock **de la sucursal**. La comprobación se hace antes de escribir, así que un rechazo no deja nada a medias aunque no haya transacción.
- El reinicio masivo de inventario borra el stock por sucursal (todo vuelve a la Matriz) antes de dejar todo en 0.

**Rutas:**
- `GET /api/inventario/stock-sucursales?busqueda=&page=`: productos con control de stock y cantidad por sucursal.
- `POST /api/inventario/transferencias`: dos movimientos, `TRANSFERENCIA_SALIDA` y `TRANSFERENCIA_ENTRADA`, con la misma referencia `TRF-…`. El total no cambia.
- `POST /inventario/movimientos` acepta `sucursalId`.
- La lista de movimientos y el CSV traen la sucursal y aceptan `?sucursalId`.

**Pantalla:**
- **Productos → Por sucursal**: una tabla con una columna por sucursal (la Matriz marcada con ★ y los negativos en rojo) y el botón **⇄ Transferir**, que indica lo disponible en el origen.
- «Registrar movimiento» tiene un selector de sucursal.
- Movimientos tiene una columna Sucursal y filtros de transferencia.
- La Ayuda (Sucursales) incluye «Stock por sucursal».

**Pruebas:** integración contra PostgreSQL con:
- todo en la Matriz al empezar;
- transferencia, y el rechazo de una transferencia mayor a lo disponible;
- factura en la caja de la sucursal, que descuenta de ella;
- venta sin stock en la sucursal, rechazada sin mover nada;
- anulación desde la caja de la Matriz, con el stock de vuelta en la sucursal;
- ajuste por sucursal;
- filtro de movimientos.

La migración se aplicó dos veces sin avisos, y `prisma migrate diff` no muestra diferencias.

**Queda para después:**
- La lista de Productos muestra el stock **total**; el de cada sucursal está en la pestaña «Por sucursal». El POS no muestra stock.
- El stock mínimo es por producto, no por sucursal.
- La app móvil no envía `X-Caja-Id`, así que registra en la Matriz.

## 5. Sucursales, fase 4: reportes por sucursal

- **Ruta `GET /api/estadisticas/ventas-por-sucursal?desde=&hasta=`** (permiso `estadisticas.ver`):
  - por defecto, el mes en curso;
  - responde 400 si la fecha inicial es posterior a la final.
- **Ventas por sucursal:**
  - usa `groupBy` de Prisma por `(establecimiento, puntoEmision)` sobre las facturas AUTORIZADO/HISTORICO no anuladas y las notas de venta no anuladas, el mismo criterio de «venta real» que el Dashboard y las Estadísticas;
  - `agruparVentasPorSucursal` (`utils/estadisticas.js`) arma la jerarquía sucursal → punto de venta con totales, IVA, comprobantes, ticket promedio y participación;
  - un establecimiento sin sucursal registrada se muestra como «Establecimiento 00X».
- **Valor del inventario:** con Inventario y Sucursales activos, la respuesta incluye el valor del inventario de cada sucursal hoy (stock × costo, unidades y productos sin stock), calculado con `stockPorSucursal` de la fase 3.
- **Pantalla:** en **Estadísticas**, la tarjeta «Ventas por sucursal y punto de venta»:
  - rango de fechas, filas por sucursal que se despliegan para ver sus puntos, barra de participación y exportación a CSV;
  - abajo, la tabla del valor del inventario por sucursal;
  - se oculta si la empresa factura desde un solo punto y no lleva stock por sucursal.
- **Nuevas funciones** en `utils/exportCsv.js`: `filasACsv` y `descargarCsvLocal`, para un CSV armado en el navegador con BOM para Excel.
- **Pruebas:**
  - `agruparVentasPorSucursal` (unitaria);
  - `filasACsv` (vitest);
  - integración contra PostgreSQL: la ruta corre sobre la base real, el valor del inventario de la sucursal Sur es 3 × $2 y un rango inválido responde 400.

**Qué cubre cada reporte:**
- Ventas y valor del inventario: este reporte.
- Caja: Caja Diaria → Todas las cajas (fase 2) y su historial con la columna Caja.
- Movimientos de inventario: Productos → Inventario, con la columna Sucursal y el CSV (fase 3).

## 6. Terminales POS: Sunmi, Zebra e impresoras Bluetooth (app móvil)

**Módulo nativo nuevo `mobile/modules/aela-terminal`** (solo Android, como `aela-impresora-red`):
- **Impresora interna Sunmi** (`SunmiImpresora.java`):
  - usa el SDK oficial `com.sunmi:printerlibrary:1.0.24` de Maven Central;
  - antes de usarlo se descargó y se revisó su API con `javap`: `InnerPrinterManager.bindService` → `SunmiPrinterService.sendRAWData(byte[], InnerResultCallback)`, `updatePrinterState`, `getPrinterPaper` y `hasPrinter`;
  - está escrito en Java porque `ICallback` no es pública y Kotlin no permite sobrescribirla;
  - imprime **los mismos bytes ESC/POS** que el servidor ya arma para la impresora de red.
- **Lector integrado:**
  - **Sunmi**: escucha el aviso `com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED`;
  - **Zebra**: `configurarDataWedge()` crea el perfil «AELA» por la API de intents de DataWedge, sin SDK: lector activo, salida por intent `<paquete>.SCAN` en broadcast y salida de teclado apagada;
  - cada código llega a JavaScript como el evento `onCodigo`;
  - el receptor usa `RECEIVER_EXPORTED` en Android 13 y posteriores.
- **Impresoras Bluetooth ESC/POS emparejadas:**
  - se conecta por el perfil serie SPP (UUID 0x1101) y envía los datos en bloques de 512 bytes;
  - usa el permiso `BLUETOOTH_CONNECT`, que la app pide al elegirla;
  - el manifiesto agrega `<queries>` para Sunmi y DataWedge (Android 11+).

**App:**
- `utils/terminal.ts` guarda en el equipo, con SecureStore, la impresora (`red`, `sunmi` o `bluetooth`), el ancho del papel, la impresora Bluetooth y si se usa el lector.
- **`usePrint`:** el nuevo intento 0 imprime en la terminal si está elegida. Si falla, ofrece probar con la impresora de red o el PDF. El cajón también se abre por la terminal.
- **`useEscanerVenta`:** con el lector activo, el gatillo agrega productos en POS, Factura, Pedidos y Comandas. Solo escucha mientras la pantalla está a la vista (`useFocusEffect`), así que no agrega en dos pantallas a la vez.
- **Configuración → Terminal** (`components/ConfigTerminal.tsx`) muestra:
  - el equipo detectado;
  - la elección de impresora, el estado de la Sunmi y la lista de equipos Bluetooth emparejados;
  - el ancho del papel y el botón *Imprimir prueba*;
  - el interruptor del lector.
  - Solo aparece en la app instalada.
- **Servidor:** `POST /impresora/recibo/:tipo/:id/generar?destino=terminal&ancho=58|80` usa el ancho de la terminal y no exige que la impresora de red de la empresa esté habilitada.

**PAX: no se pudo.** Su impresora y su lector se manejan con el SDK propietario NeptuneLite, que no es público: se pide al distribuidor PAX. En un PAX la app funciona igual, con la impresora de red, el agente o el PDF, y la pantalla Terminal lo explica.

**Verificación y lo que falta:**
- `tsc` sin errores, y las pruebas web y del servidor pasan.
- El código nativo (Kotlin/Java) no se podía compilar en el equipo local (no hay Android SDK) y EAS no tiene sesión iniciada. Por eso se agregó el workflow **`.github/workflows/app-android.yml`** (commit `a456169`).
  - Compila la app en GitHub Actions **sin cuenta de EAS**: `npm ci`, `tsc`, `expo prebuild` y `gradlew assembleRelease` para arm64-v8a y armeabi-v7a (Sunmi V2 es de 32 bits).
  - Corre solo con cada push que toque `mobile/**`, o a mano desde Actions.
  - **Primera compilación: correcta (2026-12-21, unos 10 minutos).** Los módulos nativos `aela-terminal` (SDK Sunmi, DataWedge, Bluetooth) y `aela-impresora-red` compilaron sin errores.
- **APK de pruebas** (siempre la última versión): **https://github.com/raocampo/AELAERP/releases/download/app-android/aela-app.apk** (unos 54 MB).
  - También queda como artefacto del run, durante 14 días.
  - Está firmado con la clave de depuración de la plantilla, así que sirve **solo para pruebas**. Antes de instalarlo hay que desinstalar otra AELA instalada desde EAS o la tienda, porque Android no deja reemplazar una app con otra firma.
  - Para publicar en Play Store sigue haciendo falta EAS (`npm run build:android`), o bien una clave propia configurada como secreto del repositorio.
- **Qué se puede probar en un celular común:**
  - que la app funcione como antes;
  - que Configuración → Terminal detecte el equipo;
  - la impresora Bluetooth ESC/POS emparejada (Imprimir prueba y un recibo del POS).
  - En un celular que no es Sunmi, «Interna Sunmi» aparece como «No detectada», y es lo esperado.
- **Falta probarlo en equipos reales:** una Sunmi (V2/V2s/T2), una Zebra (TC21/TC26/TC52) y una impresora Bluetooth ESC/POS de 58 mm.
- Si DataWedge de algún modelo no acepta `PLUGIN_CONFIG` con varios plugins (versiones anteriores a la 6.9), hay que configurar el perfil a mano en la app DataWedge: perfil para el paquete `com.corpsimtelec.aela`, salida Intent con acción `com.corpsimtelec.aela.SCAN` en modo broadcast, y salida de teclado apagada.

## 7. Taller (Equipos y Servicio Técnico) en la app móvil

**Pedido:** en la captura de la app del celular no aparecía el módulo de equipos y servicio técnico. La app no lo tenía: solo existía en la web.

**Qué se hizo (commit `4cfd787`):**
- **Pestaña «Taller»** (`mobile/app/(tabs)/taller/`).
  - Aparece si la empresa tiene el módulo Equipos, el taller está activo en Config Sistema y el usuario tiene permiso de servicio (recepción, técnico, entrega o equipos.gestionar).
  - El rol **Técnico** entra directo al taller y no ve POS, Mesas, Inventario ni Facturas.
- **Tablero** (`index.tsx`):
  - filtro por estado con conteos (`/servicio-tecnico/resumen`) y «Mis órdenes» para el técnico;
  - búsqueda por número, cliente, IMEI (también con la cámara) o modelo;
  - botón «Recibir equipo» para quien tiene permiso de recepción.
- **Detalle de la orden** (`[id].tsx`):
  - llamar al cliente, o escribirle por WhatsApp con los mismos mensajes de la web (orden de ingreso, hallazgo, presupuesto, repuesto, listo, libre); el aviso queda en el historial;
  - diagnóstico y presupuesto, y cambio de estado con las transiciones que da el servidor, con una nota opcional;
  - respuesta del cliente al presupuesto (aprobó o rechazó, quién y por qué medio);
  - fotos con la cámara o la galería: se reducen a 1600 px y se marcan como `CELULAR`; verlas y eliminarlas;
  - clave de desbloqueo (solo el técnico) e historial.
- **Recibir equipo** (`nueva.tsx`):
  - cliente por nombre o cédula/RUC; si no existe, se consulta el SRI o se registra a mano. Se puede completar el teléfono para WhatsApp;
  - equipo por IMEI/serie (cámara o teclado), o elegido de los equipos del cliente; si no está registrado se registra en el momento (tipo, marca, modelo, identificadores o «sin número de serie»);
  - tipo de trabajo, falla (sugerencias por tipo de equipo), accesorios, estado físico, clave, plazo de entrega, técnico, prioridad y valor estimado.
- **Se quedan en la web o el POS:** cobro y entrega (ahí se factura), anticipos, ítems con repuestos y precios, e impresión de la orden.
- **Servidor:** `GET /servicio-tecnico/ordenes/:id` devuelve `urlConsulta` (la app no conoce el dominio de la web), y `POST /ordenes/:id/fotos` acepta `origen=CELULAR`.
- **App:** permisos `equipos.*`, `servicio.*` y `tradein.aprobar`, y el rol Técnico en `mobile/utils/roles.ts`; nuevas dependencias `expo-image-picker` y `expo-image-manipulator`.
- **Corrección:** la flecha «→» se veía como «ʼn» en el celular. En los textos de la app se cambió por «/» o «a».
- **Verificación:** `tsc` sin errores y 445/445 pruebas del servidor. El APK se recompila solo con este push, en el mismo enlace.
- **Falta probar en el celular:** recibir un equipo, tomar fotos, cambiar de estado y enviar el WhatsApp.

## 8. Trato de «usted», Configuración por pestañas y Utilitarios

Pedido: unificar el trato a «usted» en todo el sistema, ordenar Configuración del Sistema (era un solo recuadro largo) y crear un apartado «Utilitarios» para las descargas.

### Configuración del Sistema por pestañas
- `ConfiguracionSistema.jsx`: pestañas General, Ventas y caja, Módulos, Inventario, Impresión y Utilitarios. La pestaña activa va en la URL (`?seccion=utilitarios`), así se puede enlazar y sobrevive a recargar.
  - **General**: plan, modo de trabajo, correo y resumen.
  - **Ventas y caja**: caja diaria, POS y sucursales.
  - **Módulos**: importación, mesas, equipos, módulos avanzados, vendedor y talento humano.
  - **Inventario** e **Impresión**: lo de siempre.
- El botón Guardar se oculta en Utilitarios (allí no hay nada que guardar).

### Utilitarios (`Sistema/Utilitarios.jsx`)
- **Agente de impresión**:
  - descarga del `.exe` de Windows (release `agente-impresion`) y del `.cjs` para Mac/Linux;
  - estado del agente y su configuración usando la IP de la impresora de red o de cocina;
  - si no hay IP, indica que primero se configure en la pestaña Impresión.
- **App AELA para Android**: descarga del APK de pruebas (release `app-android`), pasos de instalación y aviso de desinstalar otra versión firmada distinta.
- En la pestaña Impresión, el recuadro del agente se cambió por un aviso con botón «Ir a Utilitarios».
- La Ayuda tiene la sección «Configuración del Sistema — pestañas y Utilitarios», y las rutas de la Ayuda se actualizaron (Ventas y caja, Impresión, Módulos → Equipos, Módulos → Mesas y Comandas).

### Trato de «usted»
- Se convirtieron a «usted» los textos que ve el usuario en la web, la app móvil y los mensajes del servidor:
  - errores de la API y avisos de plan o suscripción;
  - correos de bienvenida, de contacto y de demostración;
  - RIDE («Descargue su factura»);
  - mensajes del SRI, del buzón y de la impresora.
- Se dejaron como están:
  - las instrucciones internas del asistente de IA (`mcpServidor.js`, `mcpAcciones.js`, `routes/mcp.js`) y los ejemplos de preguntas que el usuario le escribe al asistente;
  - descripciones en tercera persona de botones y campos («Acepta .xlsx», «Imprime por WiFi», «Vuelve a leer el XML…»);
  - sustantivos («Consulta de IMEI», «Copia del cliente», «Marca»);
  - estados («Espera aprobación», «Espera repuesto»);
  - los registros internos (`console.log`).
- **Página pública (landing)**: no se tocó. Es texto de marketing y conviene decidir el tono aparte.
- Prueba ajustada: `test/contactoPublico.test.js` (asunto y textos del acuse en «usted»).
- Verificación:
  - backend 445/445 pruebas;
  - frontend 78/78, eslint sin errores, build OK;
  - app: `tsc` sin errores.

## 9. Configuración del Sistema: mejoras de diseño

A pedido del usuario, tras ver capturas de General y Módulos:
- **Módulos**: menú lateral con cada módulo, su descripción y su estado (Activo/Inactivo, o 8/9 en «Módulos del plan»); el panel de la derecha muestra solo el módulo elegido a todo lo ancho (`?seccion=modulos&modulo=equipos`). Antes eran seis tarjetas en columnas de alturas muy distintas.
  - Equipos se ordenó en apartados: Funciones (casillas en dos columnas), Parámetros del taller (rejilla) y Textos impresos.
  - «Módulos avanzados» pasó a llamarse «Módulos del plan» y sus casillas van en dos columnas.
  - El interruptor principal de cada módulo va destacado.
- **General**: plan compacto (módulos como etiquetas con ✓ y aviso del candado a la derecha); «Modo de operación» y «Correo electrónico» lado a lado (el correo ya no es desplegable: botón de prueba visible y datos técnicos en «Datos técnicos del servidor de correo»); resumen de módulos en rejilla verde/gris (antes rojo para lo apagado).
- Pestañas con estilo de selector y el morado del sistema; **barra de Guardar fija** al pie; página más ancha (1240 px); en celular el menú de módulos pasa a desplazamiento horizontal.
- Verificado con capturas en Edge (escritorio y 400 px de ancho) usando una página de prueba temporal que no se subió.

## 10. Impresión con menú lateral, subpestañas en Equipos y agente por sistema operativo

- **Pestañas del encabezado** a todo el ancho (cada una ocupa la misma parte; en celular se desplazan).
- **Impresión** con el mismo diseño que Módulos (`?seccion=impresion&imp=termica|recibo|cocina|agente`):
  - Impresora térmica: la conexión se elige con tarjetas (Sin impresora / Red / USB), luego datos, papel y cajón y «Probar impresión»; en modo Red, aviso con botón a Utilitarios.
  - Recibo POS y kiosko; Impresora de cocina (si Mesas está apagado, botón para ir a activarlo); Agente de impresión (3 pasos y botón a Utilitarios).
  - Se quitaron los botones «Guardar impresora»: el botón general guarda también la impresora, pero solo si se cambió algo (`impCambiada`), para no pisarla con valores por defecto si no cargó.
- **Equipos y Servicio Técnico**: subpestañas Funciones (con contador 7/7), Parámetros del taller y Textos impresos (`&sub=`).
- **Agente de impresión** (Utilitarios): pestañas Windows / macOS / Linux; se abre la del sistema del equipo («Este equipo»).
  - Windows: descarga del .exe y 3 pasos.
  - macOS y Linux: descarga de Node.js (https://nodejs.org/es/download, versión LTS, 18 o superior, que el agente necesita) y del .cjs; comandos listos para copiar (ya con la clave cuando se genera); arranque automático opcional (macOS: `iniciar-agente.command` en Ítems de inicio; Linux: `@reboot` en crontab).
- Verificado con capturas en Edge (escritorio y 400 px) con una página de prueba temporal que no se subió.

## 11. Utilitarios con menú lateral y respuesta a solicitudes de demo

### Utilitarios
- Mismo diseño que Módulos e Impresión (`?seccion=utilitarios&util=agente|android`): menú con estado (agente Conectado / Desconectado / Sin instalar, que `AgenteImpresion` informa con `onEstado`) y panel a todo lo ancho.
- App Android: código QR para descargar el APK con el celular (`GET /api/configuracion-sistema/qr-app-android`, dirección fija, QR en memoria).

### Correo de solicitud de demo: la respuesta no salía
- **Causa:** el botón «Responder con esta plantilla» era un enlace `mailto:`. El correo web de Zoho (y Gmail web) lo bloquea: se abría `about:blank#blocked` y la respuesta nunca se enviaba.
- **Arreglo:** el correo a ventas trae «Revisar y enviar respuesta», que abre una página de AELA (`GET /api/contacto/responder?t=…`) con el asunto y el texto sugerido editables; el botón «Enviar respuesta» (POST) la envía desde AELA con copia oculta (bcc) a ventas y «Responder a» = ventas.
  - Enlace firmado con HMAC (`CONTACTO_SECRETO` o, si no existe, `JWT_SECRET`): no se puede cambiar el destinatario. Vence a los 7 días. Se usa una sola vez (en memoria). Abrir el enlace no envía nada (los antivirus de correo abren enlaces).
  - El mailto queda como enlace secundario para quien use un programa de correo instalado.
  - CORS: el propio dominio de la API (`RAILWAY_PUBLIC_DOMAIN` / `API_PUBLIC_URL`, por defecto aelaerp-production.up.railway.app) se acepta como origen, para que el formulario de esa página pueda enviar.
  - `utils/email.js`: Resend ahora pasa `bcc`.
- **Acuse automático al visitante:** está en producción desde el 17-dic, así que a Liliana se le intentó enviar a las 12:11. No se puede confirmar sin los registros de Railway (puede estar en Spam). Desde ahora, si el acuse falla, ventas recibe el aviso «No se pudo enviar el acuse a …» con el motivo; y el correo a ventas indica que se envió el acuse.
- Pruebas: 5 nuevas en `test/contactoPublico.test.js` (enlace firmado, página, envío único con bcc, enlace alterado o vencido, CORS en producción). Backend 449/449.
- **Para el usuario:** contestar a Liliana con «Revisar y enviar respuesta» desde un correo de solicitud nuevo, o con «Responder» en Zoho (el correo ya trae «Responder a» = visitante). Los correos anteriores siguen con el botón viejo.

## 12. Pruebas del día completo (POS, compras, caja) y firma electrónica

### Pruebas automáticas del flujo del día
- Nuevo `backend/test/flujoDiaPosCompraCierre.test.js` (9 pruebas, base en memoria; no toca la base real ni el SRI). Encadena las funciones reales de inventario, caja y bancos tal como las llama la creación de factura y de compra, y las rutas reales de `routes/caja.js`:
  - Día completo: apertura 50 → venta en efectivo (unidades y paquete; el servicio no mueve stock) → venta mixta efectivo + transferencia (un movimiento bancario) → compra pagada en efectivo (entrada al inventario con costo unitario por paquete, egreso con IVA) → ingreso y egreso manuales (el reintento no duplica) → cierre con arqueo y diferencia → con la caja cerrada se rechazan cierre, apertura y movimientos.
  - Anulación de venta: devuelve stock y resta de la caja.
  - Stock insuficiente rechazado (o permitido en negativo si está configurado); transferencia sin banco rechazada antes de tocar el inventario.
  - Venta sin apertura crea la caja del día; segunda apertura 409; caja diaria deshabilitada 403 sin movimientos; movimientos inválidos 400; permiso `caja.gestionar` exigido.
- Comprobado que las pruebas fallan si cambia el resultado esperado. Backend 459/459.

### Firma electrónica (landing y correos)
- Landing: sección «Firma electrónica» después de «Cómo empezar», enlace en el menú (escritorio y móvil), opción «Firma electrónica» en el formulario de contacto (el botón «Solicitar firma electrónica» la deja elegida), botón de WhatsApp y enlace desde la pregunta frecuente sobre la firma. **Sin precios.** Datos del distribuidor usados: entidades acreditadas por ARCOTEL, trámite 100 % en línea, emisión los 365 días, vigencias de 7 días a 5 años.
- Backend (`routes/contactoPublico.js`): si el plan es «Firma electrónica», el correo a ventas dice «Solicitud de firma electrónica», el acuse al visitante es propio («Recibimos su solicitud de firma electrónica…», le enviaremos requisitos y valor) y la respuesta sugerida pregunta si es para persona natural o empresa y qué vigencia necesita. Prueba nueva en `contactoPublico.test.js`.
- Versiones de caché: `inicio.css?v=3`, `main.js?v=4`.
- Buzón propio: las solicitudes con plan «Firma electrónica» llegan a `ventas.firmaelectronica@corpsimtelec.com` (variable opcional `CONTACTO_FIRMA`); el acuse responde a ese buzón y «Revisar y enviar respuesta» le envía la copia oculta. Las demás siguen en `CONTACTO_DESTINO` (ventas@).

### Menú de la landing reorganizado
- Antes: 7 enlaces (Soluciones, Módulos, Planes, Firma electrónica, Recursos, Preguntas, Contacto); «Firma electrónica» se partía en dos líneas y las páginas internas repetían otro menú (Características, Módulos…).
- Ahora, igual en `index.html`, `guias.html`, `herramientas.html` y `guia-anular-factura.html`: **Producto ▾ · Planes · Recursos ▾ · Contacto** + Prueba gratis + Acceder.
  - Producto: El sistema (Soluciones por negocio, Módulos, Normativa ecuatoriana, Asistente con IA) y Para empezar (Factura en tres pasos, **Firma electrónica** destacada con etiqueta «Nuevo», Seguridad).
  - Recursos: herramientas SRI y guías; «Preguntas frecuentes» pasó aquí.
  - Móvil: mismos grupos con títulos; Firma electrónica resaltada.
  - El botón del desplegable se marca cuando la sección visible es una de las suyas; en las páginas internas «Recursos» queda marcado.
- Estilos del menú en `style.css` (lo cargan todas las páginas). Versiones: `style.css?v=5`, `inicio.css?v=5`, `main.js?v=5`.

### Variables de Railway
- `SMTP_SOPORTE` solo es el **destino de avisos internos** (error al crear una cuenta, pago de suscripción por transferencia, errores graves del servidor como máximo uno por hora, prueba de SMTP); no interviene en el envío de facturas. Valor anterior: corpsimtelec@gmail.com. **Decisión (2026-12-21):** se creó `soporte@corpsimtelec.com` y el usuario pone ese valor en Railway.

### Buzones de CorpSimtelec (decisión 2026-12-21)
| Buzón | Para qué | Dónde aparece |
|---|---|---|
| `info@corpsimtelec.com` | Información general de los productos de CorpSimtelec | Landing (Contacto «Información», pie), «¿No tiene una cuenta?» del login, pie de correos de comprobantes y proformas |
| `soporte@corpsimtelec.com` | Avisos internos del sistema y ayuda a clientes | `SMTP_SOPORTE` (y valor por defecto en `utils/email.js`), pie del correo de bienvenida, mensaje de cuenta en configuración (backend y login), registro (cuenta demorada, error al crearla, correo que no llega), Contacto «Soporte 24/7» de la landing, Ayuda del sistema |
| `ventas@corpsimtelec.com` | Solicitudes de demo del formulario (`CONTACTO_DESTINO`) | Landing (Contacto «Ventas») |
| `ventas.firmaelectronica@corpsimtelec.com` | Solicitudes de firma electrónica (`CONTACTO_FIRMA`) | Landing (Contacto «Firma electrónica») |
| corpsimtelec@gmail.com | Remitente actual de correos (`SMTP_USER`); ver pendiente del remitente institucional | — |

- El pie de los correos de comprobantes y proformas (los recibe el cliente final del suscriptor) **se deja como está, con info@** (decisión 2026-12-21): los clientes pequeños solo facturan y no necesitan más.

### Pendiente de análisis: contacto del emisor en el pie de comprobantes (clientes grandes)
Idea del usuario: para clientes grandes, poder configurar su contacto y que el pie del correo de la factura muestre **los dos**: el contacto de AELA y el del emisor.
- Datos que ya existen en `empresas`: `email` y `telefono` (además de los del representante legal y la contadora, que no corresponden aquí).
- Por analizar antes de implementar:
  - Dónde se configura: probablemente Configuración del Sistema › General o Equipos › Textos, con interruptor «Mostrar mi contacto en el pie de los comprobantes» y campos correo / teléfono / WhatsApp (por defecto los de la empresa).
  - Si va por plan (solo planes superiores) o para todos con el interruptor apagado.
  - Textos del pie: «Consultas sobre este comprobante: [emisor]» y aparte «Sistema de facturación AELA ERP: info@…», para que el cliente final sepa a quién escribir.
  - Dónde se aplica: `templateDocumentoFiscal` (`utils/email.js`: facturas, notas de crédito/débito, notas de venta, retenciones, reenvíos de `utils/correoFacturas.js`) y el correo de proformas (`routes/proformas.js`). ¿También el RIDE (PDF)?
  - Que el «Responder a» del correo sea el del emisor cuando esté configurado (hoy `enviarDocumentoFiscal` no pone «Responder a»: si el cliente final contesta, la respuesta va al remitente de AELA).

### Pendiente: remitente institucional para facturas (paso 2, para más adelante)
Hoy las facturas y demás correos a clientes salen desde corpsimtelec@gmail.com (`SMTP_USER` / `SMTP_FROM`). Para pasarlos a `info@corpsimtelec.com` (Zoho):
1. En Zoho Mail generar una **contraseña de aplicación** para info@corpsimtelec.com.
2. En Railway, antes de cambiar, copiar los valores actuales de Gmail a `SMTP_HOST_BACKUP`, `SMTP_PORT_BACKUP`, `SMTP_USER_BACKUP`, `SMTP_PASS_BACKUP`, `SMTP_FROM_BACKUP` y `SMTP_SECURE_BACKUP` (respaldo automático de `enviarConFallback` si Zoho falla).
3. Cambiar `SMTP_HOST` = `smtppro.zoho.com` (o el que indique la cuenta de Zoho), `SMTP_PORT` = 465, `SMTP_SECURE` = true, `SMTP_USER` = info@corpsimtelec.com, `SMTP_PASS` = contraseña de aplicación, `SMTP_FROM` = `AELA ERP <info@corpsimtelec.com>`.
4. Verificar: «Probar SMTP» en Configuración del Sistema, enviar una factura de prueba y un formulario de la landing (acuse al visitante). Revisar que no llegue a Spam (SPF/DKIM de corpsimtelec.com en Zoho).

### Pendientes
- Remitente institucional para facturas (paso 2, ver arriba).
- Precios de la firma electrónica cuando se decidan (landing y respuesta sugerida).
- Decisión del trato en la landing (tú / usted); la sección nueva usa redacción impersonal.
- Verificación en dos pasos.

## 13. Auditoría ampliada

**Antes:** solo algunas acciones de facturas, compras, notas de venta, guías y retenciones escribían en la tabla `auditoria`, y no había pantalla para consultarla.

**Ahora:**
- **Registro automático** (`middlewareAuditoria` en `utils/auditoria.js`, montado en `app.js` después del tenant): cada POST/PUT/PATCH/DELETE con respuesta 2xx de un usuario con sesión guarda usuario, empresa, fecha, IP, navegador, módulo (primer tramo de la ruta), acción (CREAR, EDITAR, ELIMINAR, ANULAR, CERRAR, ABRIR, ENVIAR, IMPORTAR…), número de registro (de la ruta o el `id` de la respuesta) y el cuerpo enviado.
  - Nunca guarda contraseñas, firma .p12, tokens, claves, claves o patrones de desbloqueo de equipos ni archivos (`data:`); textos largos y listas se recortan (máx. 8 KB por registro).
  - No registra: consultas hechas con POST (buscar, pdf, xml, calcular, validar…), rutas públicas, el agente de impresión, la impresora, avisos, MCP ni la API externa.
  - Si la ruta ya registró por su cuenta (`registrarAuditoria({ req, … })`), no se duplica.
- **Antes y después** (`req.auditoria = { antes }`): solo los campos que cambiaron en Configuración del Sistema, Usuarios (rol, permisos, activo; el cambio de contraseña queda como nota sin el valor) y Productos (precios, costos, stock mínimo…).
- **Ingresos al sistema** (`routes/auth.js`): LOGIN y LOGIN_FALLIDO (usuario escrito y motivo, nunca la contraseña).
- **Consulta** (`routes/auditoria.js`, permiso nuevo `auditoria.ver` = administrador y contador; no se puede dar como permiso extra):
  - `GET /api/auditoria` con filtros desde/hasta (día de Ecuador), usuario, módulo, acción y n.º de registro; 50 por página.
  - `GET /api/auditoria/filtros`, `GET /api/auditoria/exportar` (CSV con «;», hasta 5000 filas, cambios como «campo: antes → después»).
- **Pantalla** Administración → **Auditoría** (`components/Auditoria/`): filtros (última semana por defecto), tabla con chips de color por acción, detalle desplegable (operación, IP, navegador, tabla Campo / Antes / Después o datos enviados), paginación y Exportar CSV. En celular las filas pasan a tarjetas.
- Pruebas: `backend/test/auditoria.test.js` (9) y `frontend/src/components/Auditoria/auditoriaUtils.test.js` (3). Backend 469/469, frontend 81/81. Revisado con capturas (escritorio y 400 px) con la API simulada.
- **Pendiente sugerido:** depuración automática de registros antiguos (p. ej. más de 2 años) si la tabla crece mucho.

### SBU 2027
- Ya estaba cargado: `SBU_POR_ANIO[2027] = 500` en `backend/utils/sbuEcuador.js` (Decreto Ejecutivo 538). La nómina de 2027 y el décimo cuarto lo usan solos. Solo se actualizaron los textos de ejemplo (placeholder 482 → 500) en Configuración del Sistema y en la ficha del empleado.

## 14. Limpieza de `estado-proyecto.md`

- Tenía 1102 líneas: resumen, historial de sesiones de abril a julio con numeración desordenada y una lista de pendientes desactualizada (seguía pidiendo Sucursales 2 a 4, modo sin conexión y auditoría, ya hechos).
- **Historial:** copia íntegra en `docs/estado-proyecto-historial-hasta-2026-12-19.md` (no se borró nada).
- **Nuevo `estado-proyecto.md`** (unas 250 líneas), como foto actual:
  1. plataforma e infraestructura, con la tabla de buzones;
  2. qué hace el sistema por área;
  3. valores anuales;
  4. consideraciones técnicas;
  5. pendientes vigentes al 21-dic, agrupados (con fecha, pruebas del usuario, decisiones, contador, terceros, desarrollo sugerido);
  6. documentos de referencia.
- Datos comprobados contra el código: ubicación del agente (`frontend/public/agente-impresion/`), workflows de CI, A5 (orden de servicio, no RIDE), SBU 2027.
- `SMTP_SOPORTE` = soporte@corpsimtelec.com ya cambiado en Railway por el usuario (21-dic).
