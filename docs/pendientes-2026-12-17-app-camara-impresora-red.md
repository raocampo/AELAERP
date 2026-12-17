# App móvil al día con la web (cámara) e impresora de red desde cualquier equipo

Fecha: 2026-12-17.

## Pedido

1. Revisar si la app móvil ya lee códigos con la cámara, como la web, y ponerla
   al día con lo que le falte.
2. Poder imprimir en la impresora POS de red desde cualquier equipo de la misma
   red, tanto desde la web como desde la app.

Los terminales Sunmi, Zebra y PAX **no** entran en esta tarea; su plan está en
`plan-2026-12-17-app-movil-terminales.md`.

## Diagnóstico

- **Web.** Ya tenía:
  - el botón 📷 en POS, factura, nota de venta, compras, etiquetas, toma
    física y productos;
  - "Crear producto" con el código leído cuando no existe;
  - "📱 Lector celular": el celular como lector del computador.
- **App.** Faltaba:
  - **no leía códigos con la cámara** en ninguna pantalla;
  - no tenía crear el producto desde la venta;
  - no podía hacer de lector del computador;
  - el formulario de producto no tenía código auxiliar.
- **Versiones de la app mezcladas.** `expo` estaba en la 54, pero el resto
  seguía en la 53 (`react-native` 0.79, `expo-router` 5…). Así no se podía
  agregar la cámara y el build podía fallar.
- **Impresión "por red".**
  - En la web y en la app, el **servidor** (Railway, en internet) intentaba
    conectarse a la IP de la impresora, por ejemplo `192.168.1.100`. Eso
    **nunca funciona con una IP privada del local**: solo funcionaba si la
    impresora estaba expuesta a internet.
  - Un navegador no puede abrir conexiones TCP, así que la web necesita un
    intermediario en el local.
- **Modo de impresora entre app y web.** La app guardaba "impresora activada"
  sin `impresoraModo`, así que la web seguía mostrando "Sin impresora térmica".

## Qué se hizo

### 1. App móvil: versiones alineadas con Expo SDK 54

- Se ejecutó `expo install --fix`. Resultado:
  - `react-native` 0.81.5, `react` 19.1.0, `expo-router` 6;
  - `react-native-reanimated` 4 con `react-native-worklets`;
  - se agregaron `expo-linking` y `react-dom` 19.1.0.
- **`babel.config.js`:** se quitó el plugin de reanimated, porque en SDK 54 lo
  agrega `babel-preset-expo`.
- **`hooks/usePrint.ts`:** ahora usa `expo-file-system/legacy`, porque la API
  anterior se movió ahí en la versión 19.
- **`expo-doctor`:** pasa las 18 revisiones.
- **Versión de la app:** 1.1.0.

### 2. App móvil: lectura con la cámara (como la web)

- **`components/EscanerCamara.tsx`** (`expo-camera`):
  - formatos EAN-13/8, UPC, Code 128/39/93, ITF, Codabar y QR;
  - modo continuo para leer varios productos seguidos;
  - no repite el mismo código antes de 1,5 s;
  - linterna;
  - permiso de cámara, con enlace a los ajustes si fue negado;
  - ignora el QR de vinculación del computador.
- **`hooks/useEscanerVenta.tsx`:** busca el producto con el código exacto
  (principal o auxiliar, `utils/lectorCodigos.ts`) y lo agrega.
  - Si el producto no existe y el usuario tiene `productos.gestionar`, abre
    **`components/CrearProductoRapido.tsx`** con el código cargado y, al
    guardar, lo agrega a la venta.
  - Sin ese permiso, solo avisa.
- **Botón de código de barras en:**
  - **POS, nueva factura y pedido del vendedor:** lectura continua;
  - **comanda:** una lectura por vez, porque cada ítem se guarda en el
    servidor;
  - **inventario:** abre el movimiento del producto u ofrece crearlo;
  - **nuevo producto:** en el código principal y en el **código auxiliar**,
    que es un campo nuevo.
- **`app/lector-computador.tsx`** (Config → "Usar como lector del computador"):
  - se escanea el QR de «📱 Lector celular» y cada código va a
    `/api/lector-remoto/t/:token/codigos`, igual que la página web del lector;
  - muestra el nombre y el precio del producto, o "No está en el catálogo";
  - avisa si el computador no está recibiendo.
- **`app.json`:**
  - permiso `CAMERA`;
  - plugin `expo-camera` con el texto del permiso;
  - `NSCameraUsageDescription` para iOS.
- **`utils/roles.ts`:** se agregó `productos.gestionar`, igual que en el
  backend.

### 3. Agente de impresión (impresora de red para web y app)

- **Programa:** `frontend/public/agente-impresion/aela-agente-impresion.cjs`.
  - Usa Node.js 18 o superior, sin dependencias. Se ejecuta con el
    `iniciar-agente-windows.bat`.
  - Se descarga desde Configuración → Impresión.
  - Corre en **un** computador del local. Se conecta **hacia** AELA (long-poll
    de 25 s), así que no hay que abrir puertos.
  - Recibe los tickets y los envía por TCP a la impresora.
- **Seguridad del agente:**
  - solo envía a IPs privadas (10/8, 172.16/12, 192.168/16, 169.254/16,
    127/8) y a los puertos 9100–9109, salvo `--permitir` / `--puertos`;
  - si la clave es inválida o fue revocada, se detiene.
- **Servidor** (`utils/agenteImpresion.js`, `routes/agenteImpresion.js`):
  - **Clave por empresa:** `aimp.<empresaId>.<tenant|->.<secreto>`.
    - En la BD solo va el SHA-256, en `configuracion_sistema.agenteImpresionTokenHash`
      (migración `20261217000000_agente_impresion` y `applySchemaFixes`).
    - Se muestra una sola vez.
    - Generarla o revocarla requiere `sistema.configurar`.
  - **La clave dice a qué tenant pertenece.** Debe coincidir con
    `X-Tenant-Slug`.
  - **Intentos con clave inválida:** más de 20 desde una IP en 15 min → 429.
  - **Cola en memoria.** Un ticket dura segundos. Si el agente no lo recoge en
    20 s, se avisa en lugar de quedar colgado.
  - **Rutas:**
    - `GET /estado`, `POST /clave`, `DELETE /clave`, `POST /prueba`, para el
      administrador;
    - `GET /trabajos` y `POST /trabajos/:id/resultado`, para el agente.
- **Punto de envío único:** `utils/impresoraEscPos.js → enviarTCP(ip, puerto,
  buffer, timeout, destino)`.
  - Si la empresa tiene el agente conectado, el ticket va por el agente.
  - Si no, se envía directo, como antes.
  - Si falla y la IP es privada, el error explica que hay que instalar el
    agente.
  - Se usa en: recibo del POS (`/impresora/recibo`), prueba, cajón, etiquetas y
    **ticket de cocina** (`mesas.js`).
  - **No cambió nada en las pantallas de venta.** Con el modo "Red (IP fija)",
    la web imprime por el agente apenas este se conecta.
- **Web** (`Sistema/AgenteImpresion.jsx`, dentro de Configuración → Impresión,
  visible con el modo Red o con la impresora de cocina):
  - estado: conectado (equipo y versión), sin conexión (última señal) o sin
    instalar;
  - pasos de instalación y descarga de los dos archivos;
  - generar o revocar la clave, con el comando listo para copiar;
  - "Imprimir prueba por el agente".
- **Ayuda del sistema:** sección nueva sobre el agente y una nota sobre la app.

### 4. App: impresión directa a la impresora de red

- **Módulo nativo propio:** `mobile/modules/aela-impresora-red`.
  - Usa la API de módulos de Expo, en Kotlin, solo para Android.
  - Abre la conexión TCP y envía los bytes. Se vincula solo, como cualquier
    módulo en `modules/`.
  - Se descartó `react-native-tcp-socket` porque no está probada con la
    nueva arquitectura de React Native.
- **Orden de impresión en `usePrint`:**
  1. directo desde el celular: el servidor arma el ESC/POS en `…/generar` y la
     app lo envía por TCP;
  2. por el servidor, que usa el agente si está conectado;
  3. PDF compartido.
- **Configuración de la app:**
  - "Probar conexión" imprime primero un ticket de prueba **desde el celular**
    y, si no puede, prueba por el servidor;
  - "Abrir cajón" también va directo;
  - al guardar, se envía `impresoraModo` (`red`/`ninguna`, sin pisar `usb`)
    para que la web vea la misma configuración.
- En iOS o en Expo Go no hay módulo nativo, así que se usan los pasos 2 y 3.

## Pruebas

- **`backend/test/agenteImpresion.test.js`:** 9 pruebas, con la BD y la sesión
  simuladas y una "impresora" que es un servidor TCP local:
  - IP privada o pública y formato de la clave;
  - la clave se guarda solo como hash y un cajero no puede generarla;
  - clave inválida, revocada o de otro tenant → 401;
  - **de punta a punta:** `enviarTCP` → cola → agente real → la impresora
    recibe exactamente los bytes → se confirma;
  - el error de la impresora llega a quien imprime;
  - el agente rechaza IPs públicas y puertos ajenos;
  - sin agente y con IP privada, el mensaje explica el agente;
  - si nadie recoge el ticket, se avisa por tiempo;
  - la prueba da 409 si el agente no está conectado.
- **Suite completa del backend:** 347/347.
- **Web:** ESLint sin errores, `vite build` correcto y vitest 43/43.
- **App:**
  - `tsc --noEmit` sin errores;
  - `expo-doctor` pasa las 18 revisiones;
  - `expo export --platform android` compila el bundle;
  - el vinculador automático de Expo encuentra `aela-impresora-red`.
- **Agente ejecutado de verdad:** sin clave avisa qué hacer; con el servidor
  caído reintenta sin cerrarse.

## Pendiente

- **Generar el APK nuevo con EAS** (`npm run build:apk` en `mobile/`). Lleva
  código nativo nuevo (cámara y módulo de impresión), así que la app instalada
  hoy no lo tiene hasta reinstalarla. Expo Go no sirve para probar la
  impresión directa.
- **Probar en un celular Android real:**
  - la cámara en POS, inventario y nuevo producto;
  - "Usar como lector del computador";
  - la impresión directa a la impresora de red.
- **Instalar el agente en un computador del local del cliente** y probar
  imprimir desde otro PC y desde la app fuera de la WiFi.
- **Opcional:** empaquetar el agente como `.exe` para no pedir que se instale
  Node.js.
