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
- **Pantalla** Configuración → Impresión → Agente:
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
