# Plan: app móvil AELA en terminales inteligentes

> **Estado: PLAN, sin implementar.** Fecha: 2026-12-17.

## 1. Pedido

El cliente está cotizando terminales. La app móvil debe funcionar en todos
estos modelos, ampliando la app que ya existe (`mobile/`) y activando lo
propio de cada terminal:

| Modelo | Fabricante | Impresora interna | Lector de códigos | Notas |
|---|---|---|---|---|
| TC22 (ZEB-WLMT0…) | Zebra | **No** | Sí, 2D integrado (DataWedge) | Solo Wi-Fi. Para imprimir necesita una impresora Bluetooth aparte |
| TC27 (ZEB-WCMTB…) | Zebra | **No** | Sí, 2D integrado (DataWedge) | Wi-Fi y datos móviles. Igual que el TC22 |
| Sunmi V2s | Sunmi | Sí, 58 mm | Cámara, o lector según la variante | Muy usado como POS de mano |
| Sunmi V3 | Sunmi | Sí, 58 mm | Cámara, o lector según la variante | Sucesor del V2s |
| PAX A920Pro (Duo) | PAX | Sí, 58 mm | Cámara o lector | Es también terminal de pago con tarjeta |

> Los datos de hardware de cada variante (si trae lector, la versión de
> Android) se confirman con la ficha del distribuidor antes de comprar.

## 2. Qué existe hoy

- **App `mobile/`:** Expo 54 / React Native, con:
  - login y cambio de empresa;
  - POS (`pos/index`, `pos/checkout`);
  - facturas, inventario, restaurante y vendedor;
  - pestañas que se muestran según los módulos de la empresa;
  - compilación con EAS (`eas.json`, perfil `apk`).
- **Impresión (`hooks/usePrint.ts`):**
  1. Intenta por red: el **servidor** envía el ticket por TCP a la IP de la
     impresora.
  2. Si eso falla, descarga el PDF y abre "Compartir".
- **El servidor ya genera el ticket ESC/POS** de 58 u 80 mm
  (`utils/impresoraEscPos.js`) y lo puede **devolver** a la app en lugar de
  enviarlo él (`POST /api/impresora/recibo/:tipo/:id/generar`, usado hoy por
  el modo USB de la web).

**Problemas detectados:**
1. **La impresión "por red" no funciona con impresoras del local.** El servidor
   está en la nube (Railway) y no puede llegar a una IP privada del local, como
   `192.168.x.x`. Solo funcionaría con una impresora expuesta a internet. Lo
   correcto es que **la app** se conecte directo a la impresora, porque está en
   la misma red.
2. **La app no puede usar la impresora interna** de Sunmi ni de PAX: hacerlo
   requiere el SDK del fabricante (código nativo).
3. **No hay lector de códigos integrado ni por cámara.** La búsqueda es solo por
   texto.

## 3. Arquitectura propuesta

Se crea una **capa de terminal** dentro de la app: un módulo nativo propio con
la API de módulos de Expo, en `mobile/modules/aela-terminal`. Ofrece una sola
interfaz y por dentro elige el "controlador" que corresponde al equipo.

```
App (pantallas POS, facturas, inventario…)
        │  usa solo:  imprimirTicket(doc) · onCodigoLeido(cb) · infoTerminal()
        ▼
hooks/useTerminal.ts  ── elige el controlador (automático por fabricante, o manual)
        ▼
┌─────────────┬──────────────┬──────────────┬───────────────┬────────────┬────────┐
│ Sunmi       │ PAX          │ Bluetooth    │ Red directa   │ PDF        │ Cámara │
│ (impresora  │ (SDK PAX:    │ ESC/POS      │ (TCP desde    │ (lo de hoy)│ (lector│
│ interna,    │ texto/imagen)│ (impresoras  │ la app, 9100) │            │ por    │
│ ESC/POS)    │              │ portátiles)  │               │            │ cámara)│
└─────────────┴──────────────┴──────────────┴───────────────┴────────────┴────────┘
Lectores: Sunmi (aviso interno del lector), Zebra DataWedge (aviso interno),
          PAX (SDK) y, si no hay ninguno, la cámara (expo-camera)
```

### Impresión

- **Sunmi (V2s, V3):** el servicio de la impresora interna con la librería
  oficial de Sunmi (`com.sunmi:printerlibrary`, disponible en Maven). Se envían
  **los mismos bytes ESC/POS** que ya genera el servidor; no hay que rehacer el
  ticket.
- **PAX (A920Pro):** el SDK de impresora de PAX (NeptuneLite). No recibe ESC/POS
  directo, así que se imprime el ticket como texto o como imagen. Para eso, el
  servidor agrega una variante del ticket "en líneas", armada desde el mismo
  generador para que el contenido sea idéntico.
- **Zebra (TC22, TC27):** no tienen impresora. Usan una impresora portátil
  **Bluetooth**:
  - una genérica ESC/POS de 58/80 mm se maneja con el mismo ticket;
  - una Zebra serie ZQ necesita el SDK Link-OS de Zebra, o que la impresora
    acepte ESC/POS.
  - Depende de qué impresora se cotice (ver §6).
- **Red directa:** la app abre la conexión TCP a la impresora (puerto 9100). Así
  se corrige el problema 1.
- **PDF:** queda como último recurso, igual que hoy.

### Lector de códigos

- **Sunmi:** el lector integrado avisa a la app cada lectura.
- **Zebra:** DataWedge (la app de Zebra que gestiona el lector) se configura
  para enviar cada lectura a la app. El perfil se crea solo, desde la app, la
  primera vez.
- **PAX:** con su SDK o con la cámara.
- **Cualquier otro equipo:** botón "Escanear" con la cámara (`expo-camera`).
- En todos los casos, la lectura llega al POS como "agregar producto por código"
  y a inventario como "buscar o ajustar".

### Configuración por equipo (no por empresa)

El hardware es de cada aparato, así que la configuración se guarda **en el
dispositivo**. Va en una pantalla nueva, Configuración → **Terminal**:
- muestra el modelo detectado (fabricante y modelo de Android);
- **Impresora:** Automática / Interna Sunmi / Interna PAX / Bluetooth (elegir
  equipo) / Red (IP y puerto) / Solo PDF;
- **Ancho del papel:** 58 u 80 mm;
- **Lector:** Automático / Zebra DataWedge / Cámara;
- botones **"Imprimir prueba"** y **"Probar lector"**.

Con "Automática", en un Sunmi o un PAX funciona apenas se instala, sin
configurar nada.

### Para no afectar lo existente

- Las pantallas solo cambian la llamada `usePrint` por `useTerminal`, con el
  mismo comportamiento de respaldo.
- En un celular común, todo sigue como hoy: sin impresora interna se va al PDF.
- El servidor solo **agrega** el ticket "en líneas" para PAX. El ESC/POS actual
  no cambia.
- La web no se toca.

## 4. Fases

| Fase | Contenido | Necesita |
|---|---|---|
| **1. Base y Sunmi** | Módulo `aela-terminal`; pantalla Configuración → Terminal; impresión interna Sunmi con ESC/POS; lector Sunmi; lector por cámara para todos; impresión por red directa desde la app; revisar POS y cobro en pantallas de 6" | Un Sunmi V2s o V3 para probar |
| **2. Zebra TC22/TC27** | Lector con DataWedge (perfil automático); impresión Bluetooth ESC/POS (y Zebra ZQ si se elige esa impresora) | Un TC22 o TC27 y la impresora portátil elegida |
| **3. PAX A920Pro** | Impresión con el SDK de PAX (ticket en líneas o imagen); lector | El equipo, el SDK que entrega PAX o el distribuidor, y el canal de instalación (ver §5) |
| 4. (Opcional, aparte) Cobro con tarjeta en el A920Pro | Integrar el cobro con la app de pagos del adquirente (Datafast, Medianet…) | Convenio y especificación del adquirente. Es otro proyecto |

Cada fase: compilación con EAS (APK), prueba en el equipo real y
publicación.

## 5. Riesgos y condiciones

| Tema | Detalle |
|---|---|
| **Pruebas en equipo real** | Ningún emulador tiene la impresora ni el lector de estos equipos. Hace falta al menos una unidad de cada familia (Sunmi, Zebra, PAX), prestada por el distribuidor o comprada |
| **Instalación en PAX** | Los PAX en modo producción normalmente **solo instalan apps firmadas y distribuidas por PAXSTORE**. Hay que confirmar con el distribuidor si se puede pedir una unidad en modo desarrollo y cuál es el proceso para publicar en PAXSTORE |
| **Instalación en Sunmi** | Normalmente permite instalar el APK directo. Para varios equipos existe la tienda o el administrador de Sunmi (opcional) |
| **Zebra** | Instala el APK directo, o lo distribuye un administrador de dispositivos (MDM). DataWedge ya viene instalado |
| **SDK de los fabricantes** | Sunmi: público. PAX: lo entrega PAX o el distribuidor. Zebra Link-OS: descarga gratuita con registro. Las versiones exactas se confirman al implementar |
| **Versión de Android** | Expo 54 necesita Android 7 o superior. Los modelos cotizados traen versiones más nuevas; se confirma con la ficha |

## 6. Recomendaciones para la cotización

- **POS de mano con ticket** (vender e imprimir en el mismo equipo): Sunmi V3 o
  V2s. Es el más simple de integrar y el más económico.
- **Inventario, bodega y lectura intensiva de códigos:** Zebra TC22/TC27. Son
  muy robustos, pero **no imprimen**: si hace falta ticket, hay que sumar una
  impresora Bluetooth. Conviene una que acepte **ESC/POS**, para usar el ticket
  que ya existe sin integrar otro SDK.
- **Cobrar con tarjeta en el mismo equipo:** PAX A920Pro. Hay que considerar el
  proceso de PAXSTORE y la integración con el adquirente.

## 7. Decisiones pendientes

1. ¿Qué modelos se comprarán finalmente y para qué uso (POS, inventario,
   vendedor en ruta)?
2. Si se compra Zebra: ¿qué impresora portátil? Preferible ESC/POS.
3. ¿Se puede conseguir una unidad de prueba de cada familia?
4. PAX: ¿se necesita el cobro con tarjeta integrado (fase 4)?
