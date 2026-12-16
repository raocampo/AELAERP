# 2026-12-16 — Leer códigos de barras con la cámara y con el celular

## Pedido

Usar el celular como lector de código de barras del sistema, como opción adicional
a la pistola USB, tanto en el computador (desktop) como desde el mismo celular.

## Análisis

- Antes solo se aceptaba la pistola USB (se comporta como teclado y termina con Enter)
  en POS, Nueva factura, Nota de venta, Compras, Etiquetas y Toma física de activos.
- Navegadores: `BarcodeDetector` (lector nativo) existe en Chrome de Android, macOS
  y ChromeOS, pero **no** en Chrome/Edge de Windows, Safari de iPhone ni Firefox.
  Por eso se usa ZXing (`@zxing/browser` + `@zxing/library`) como respaldo. Se
  descarga solo al abrir la cámara (chunk aparte de ~120 kB gzip).
- La cámara del navegador necesita HTTPS (producción ya lo tiene).
- Para el computador sin cámara, el celular hace de lector remoto: no hace falta
  instalar apps de terceros ("Barcode to PC", etc.).

## Lo implementado

### 1. Botón 📷 Cámara (mismo equipo)

- `frontend/src/utils/lectorCamara.js`: detector nativo o ZXing, apertura de la
  cámara trasera, pitido + vibración y filtro anti-repetición (el mismo código
  frente a la cámara no se lee dos veces; si se retira 1,5 s se vuelve a aceptar).
- `components/shared/EscanerCamara.jsx/.css`: ventana con visor, recuadro guía,
  selector de cámara y lista de leídos; modo continuo.
- `components/shared/BotonEscaner.jsx`: botón reutilizable.
- Pantallas: POS, FormFactura, FormNotaVenta, FormCompra, EtiquetasProductos (leer
  el mismo producto varias veces suma etiquetas) y Toma física de activos (las
  lecturas se encolan en orden).
- Las funciones de búsqueda por código (`agregarProductoPorCodigo`,
  `buscarPorScanner`) ahora aceptan el código como parámetro; sin parámetro siguen
  usando lo escrito en el campo (pistola USB, Enter).

### 2. Celular como lector del computador (📱 Lector celular)

- Botón en la barra superior (`components/Layout/VincularCelular.jsx`), oculto en
  pantallas < 640 px (allí se usa el 📷). Muestra un QR, el estado (punto naranja =
  esperando, verde = conectado), Desvincular y Nuevo QR.
- `context/LectorCodigoProvider.jsx` (envuelve el Layout) + `useLectorCodigo(fn)`:
  la pantalla abierta registra su manejador; los códigos van a la última registrada.
  Si no hay pantalla lectora, se muestra un aviso con el código.
- Consulta larga (long-poll, 25 s) al backend. La sesión se guarda en
  `sessionStorage` (`aela_lector_celular`) con el último código entregado, para
  que al recargar la página no se repitan productos.
- Página pública del celular: `/lector/:token` (`components/Lector/LectorCelular.jsx`):
  "Comenzar a escanear", envío manual, lista de enviados con reintento, mantiene
  la pantalla encendida (Wake Lock) y avisa "conectado" cada 20 s.

### Backend

- `backend/utils/lectorRemoto.js` (+ `test/lectorRemoto.test.js`, 7 pruebas).
- `backend/routes/lectorRemoto.js`, montado en `/api/lector-remoto`:
  - `POST /sesiones` (sesión iniciada): crea la sesión y devuelve el QR (`qrcode`).
  - `GET /sesiones/:id/codigos?desde=N&espera=ms` (sesión iniciada): long-poll.
  - `DELETE /sesiones/:id`.
  - `GET /t/:token` y `POST /t/:token/codigos` (celular, sin sesión; límite por IP).
- Seguridad: token aleatorio de 24 bytes, caduca en 12 h, máximo 3 vinculaciones
  por usuario; el celular solo puede **enviar** códigos (no lee datos de la
  empresa). Códigos de máx. 64 caracteres sin caracteres de control.
- **Todo en memoria** (no hay migración). Requiere una sola instancia del backend
  (Railway hoy corre una). Tras un despliegue/reinicio el PC muestra "El celular
  se desvinculó…" y se genera un QR nuevo. Si algún día se usan varias réplicas,
  pasar las sesiones a la base de datos o a Redis.

### Ayuda

- Nueva sección "Leer códigos de barras con la cámara o el celular" en Ayuda.

## Pruebas

- Backend: `node --test` completo + 7 nuevas del lector remoto.
- Frontend: lint 0, vitest (incluye `lectorCamara.test.js`), build OK.
- Prueba real con Chrome y cámara simulada (video Y4M con un código de barras):
  - página del celular leyó EAN-13 `7861234567898` y Code 128 `PRUEBA-123` vía ZXing
    (Chrome Windows no tiene BarcodeDetector), ~0,4 s;
  - recorrido completo con backend + base temporal: PC en POS → 📱 Lector celular →
    celular abre el enlace del QR → lee el EAN → "Leche entera 1 litro" aparece en
    el carrito del POS en ~0,6 s; el estado pasa a "conectado"; al recargar el PC
    sigue vinculado y no se repite el producto.

## Pendiente (para probar en producción)

- Probar con un celular real (Android y iPhone) sobre productos reales, y con la
  cámara web de un computador.
- Si se quiere, añadir el 📷 también en Proformas y en el buscador de Productos.

## Corrección tras la primera prueba en producción (mismo día)

Prueba del usuario con un celular real: el código `7861111431144` se envió, pero
"no llegó" al sistema; además aparecían filas en rojo con el enlace del QR.

- **Filas en rojo:** el celular leía también el **QR de vinculación** que estaba en la
  pantalla del computador; el servidor lo rechazaba por largo (> 64) y se
  reintentaba. Ahora la cámara descarta en silencio los enlaces `…/lector/<token>`
  (`esEnlaceVinculacion`), los rechazos 4xx no se reintentan y el límite subió a
  300 caracteres (los QR de activos fijos traen un enlace completo).
- **"No llegó":** la consulta larga se verificó (el código llega en ~1 s). Lo más
  probable es que el producto no esté en el catálogo (el PC solo mostraba un aviso
  breve) o que el PC no tuviera abierta una pantalla de venta. Para que el usuario
  lo sepa en el celular:
  - el envío devuelve el producto (`nombre · precio`) o "⚠ No está en el catálogo"
    (búsqueda por código principal o auxiliar, sin distinguir mayúsculas, solo en
    la empresa del usuario que generó el QR);
  - el celular avisa "El computador no está recibiendo" si el PC no consultó en
    los últimos 60 s (`computadorConectado`).
- La cancelación de la espera ahora usa `res.on('close')` (más fiable que
  `req.on('close')`).

## Ingresar productos con el lector (mismo día, 3.ª entrega)

Pedido: al crear un producto, el código leído debe cargarse en el código principal
o en el auxiliar, para ingresar el catálogo y luego probar los otros módulos.

- `GestionProductos.jsx`:
  - formulario con botón 📷 en **Código principal** y en **Código auxiliar**;
  - selector *Automático / Principal / Auxiliar* (automático = primero vacío,
    principal → auxiliar; tocar un campo lo elige). `utils/lectorProducto.js`;
  - el celular vinculado llena el campo elegido; avisa si el código ya lo usa otro
    producto;
  - con el formulario cerrado, leer un código busca el producto (si existe) o abre
    **Nuevo producto** con ese código;
  - `/productos?nuevo=<código>` abre el formulario con el código cargado.
- POS, Factura, Nota de venta, Compras y Etiquetas: el aviso "No se encontró…"
  trae el botón **+ Crear producto con este código** (`utils/avisoProductoNoEncontrado.jsx`),
  que abre Productos en otra pestaña (`noopener`, para que esa pestaña no copie la
  vinculación del celular y no reciba los códigos dos veces).
- Prueba real (Chrome + cámara simulada + base temporal): código nuevo → formulario
  con principal `7869998887771`; segundo código → auxiliar `AUX-555`; guardar;
  leer de nuevo → no abre formulario y el celular muestra "Producto de prueba
  lector · $2.50"; `?nuevo=7861111431144` precarga el código.

## Crear el producto desde la venta (mismo día, 4.ª entrega)

Pedido: en POS o en una venta, si el código leído no existe, la ventana de crear
producto debe traer ya el código capturado, para solo completar lo que falta.

- Nuevo `components/shared/CrearProductoRapido.jsx/.css`: ventana "Crear producto"
  con el código leído en **Código principal**, auxiliar opcional (📷 en cada uno),
  nombre (con el cursor), precio, costo, IVA, unidad y "maneja stock" (según el
  inventario de la empresa). Al guardar (`POST /productos`) se agrega a la venta o
  compra con la misma función que un producto encontrado.
  - Se dibuja con un *portal* y detiene el `submit`: las pantallas de factura y
    compra son un `<form>`, y guardar el producto no debe emitir la factura.
  - Con la ventana abierta, un código del celular llena el campo de código vacío.
  - 403 → "su usuario no tiene permiso para crear productos"; 409 → código repetido.
- Se abre automáticamente en: POS (campo de código, cámara, celular y pistola USB),
  Nueva factura y Nota de venta (cámara/celular, y pistola USB cuando lo escrito
  tiene forma de código: sin espacios y con algún número), Compras (`compra`: el
  precio de venta no es obligatorio) y Etiquetas.
- Se quitó el aviso con botón que abría Productos en otra pestaña
  (`utils/avisoProductoNoEncontrado.jsx`); `/productos?nuevo=<código>` sigue
  funcionando.
- Prueba real: POS + celular `NUEVO-321` → ventana con el código → "Galletas de
  prueba" queda en el carrito; POS + pistola USB `USB-777` → igual; Nueva factura +
  celular `NUEVO-654` → línea agregada, único POST fue `/api/productos` (la factura
  no se emitió) y la pantalla sigue en Nueva factura.
