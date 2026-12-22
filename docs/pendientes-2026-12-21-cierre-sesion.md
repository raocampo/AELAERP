# Cierre de sesión — 21 de diciembre de 2026

Resumen del día y punto de partida para mañana. El detalle técnico de cada
tarea está en [pendientes-2026-12-21-sucursales-sin-conexion-agente-terminales.md](pendientes-2026-12-21-sucursales-sin-conexion-agente-terminales.md)
(secciones 1 a 14). El estado general y la lista completa de pendientes están en
[estado-proyecto.md](estado-proyecto.md), sección 5.

**Estado al cerrar:**
- 26 commits del día, todos publicados en producción. El último es `6620c84`.
- En cada publicación pasaron el CI de GitHub (`quality` e `integracion`), Vercel y Railway.
- Pruebas: backend 469/469, frontend 81/81, lint sin advertencias y build correcto.
- No se subió `mobile/modules/aela-impresora-red/android/.gradle/`; es archivo local y debe quedar fuera de Git.

## 1. Lo realizado hoy

| # | Tema | Commits | Sección del detalle |
|---|---|---|---|
| 1 | Agente de impresión como `.exe` de Windows | `cff876c` | 1 |
| 2 | Sucursales fase 2: caja diaria por caja física | `79790fc`, `0a64a91` | 2 |
| 3 | Modo sin conexión en Compras y Caja Diaria | `a78fec5` | 3 |
| 4 | Sucursales fase 3: stock por sucursal y transferencias | `ff03c5e` | 4 |
| 5 | Sucursales fase 4: reportes por sucursal | `dd4bd19` | 5 |
| 6 | Terminales Sunmi, Zebra e impresoras Bluetooth; APK de pruebas en GitHub Actions | `2d050c7`, `fc2c249`, `a456169`, `a13cb15` | 6 |
| 7 | Taller (equipos y servicio técnico) en la app móvil | `4cfd787`, `c318904` | 7 |
| 8 | Tildes y redacción; trato de «usted» en todo el sistema; Configuración por pestañas y Utilitarios | `72fe56b`, `352af21` | 8 |
| 9 | Configuración del Sistema: menú lateral de Módulos y rediseño de General | `d2ae2f8` | 9 |
| 10 | Impresión con menú lateral, subpestañas de Equipos, agente por sistema operativo | `cd94657` | 10 |
| 11 | Utilitarios con menú lateral; respuesta a solicitudes de demo desde AELA (el mailto lo bloqueaba Zoho) | `3cb0119` | 11 |
| 12 | Pruebas automáticas del día completo (POS, compras, cierre de caja); firma electrónica en la landing y en los correos | `effe52c` | 12 |
| 13 | Buzones: soporte@, info@, ventas@ y ventas.firmaelectronica@ | `79fda11`, `9c55d84`, `3cd7421`, `f3a8a10` | 12 |
| 14 | Menú de la landing unificado: Producto ▾, Planes, Recursos ▾, Contacto | `c85d361` | 12 |
| 15 | Auditoría ampliada: registro automático, antes y después, ingresos al sistema, pantalla Administración → Auditoría; SBU 2027 confirmado | `4186225` | 13 |
| 16 | `estado-proyecto.md` reescrito como foto actual, con el historial guardado aparte | `6620c84` | 14 |

## 2. Decisiones del usuario (21-dic)

- **Buzones de correo:**
  - info@ queda para información de los productos;
  - soporte@ es el destino de `SMTP_SOPORTE` (**ya cambiado en Railway**) y de la ayuda a clientes;
  - ventas@ recibe las solicitudes de demo;
  - ventas.firmaelectronica@ recibe las solicitudes de firma electrónica.
- **Pie de los comprobantes:** se queda con info@, porque los clientes pequeños solo facturan. Para clientes grandes hay que analizar más adelante un lugar donde configurar su contacto, de modo que el pie muestre el de AELA y el del emisor.
- **Remitente de las facturas:** pasar de Gmail a info@ con Zoho es el «paso 2», para más adelante. Los pasos están en la sección 12 del detalle.
- **Firma electrónica:** se publicita sin precios hasta que el usuario los decida.
- **SBU 2027:** USD 500, ya cargado en el sistema.

## 3. Para empezar mañana

1. **Preguntar al usuario el resultado de las pruebas en producción** que iba a hacer el 21-dic:
   - Equipos y Servicio Técnico;
   - importar ventas del SRI;
   - paginación de facturas;
   - agente de impresión;
   - correo de soporte;
   - **auditoría**: editar el precio de un producto, ingresar con una contraseña equivocada y revisar Administración → Auditoría.
2. Si salió algún error, corregirlo primero.
3. Siguiente desarrollo sugerido: **verificación en dos pasos**, con una app autenticadora como Google Authenticator. No depende de nadie y es lo último que queda de seguridad.
4. Revisar si el SRI ya publicó la **tabla de impuesto a la renta 2027**. Hay que cargarla antes de la nómina de enero en `backend/utils/tablaRentaPN.js`.

## 4. Pendientes que esperan a otros

Están completos en [estado-proyecto.md](estado-proyecto.md), sección 5.

- **Usuario:**
  - precios de la firma electrónica;
  - trato «tú» o «usted» en la landing;
  - AELA Tienda (6 respuestas y diseños);
  - remitente institucional;
  - contacto del emisor en el pie;
  - pruebas de la app en Sunmi, Zebra e impresora Bluetooth reales.
- **Contador:**
  - trade-in;
  - anticipos con forma de pago 15;
  - cuentas de gasto para las bajas;
  - tramos del pago a cuenta de utilidades;
  - notas de venta RIMPE con productos gravados.
- **Terceros:**
  - AVALAB;
  - SDK de PAX;
  - firma para Play Store (EAS o clave propia).

## 5. Puesta al día en la otra máquina (21-dic, noche)

- `git pull` de los 58 commits del 19 al 21-dic; documentación revisada: `estado-proyecto.md`, este cierre y el índice están al día y sin enlaces rotos.
- **Variables de entorno:** el backend usaba 26 variables que no estaban en ningún ejemplo. Se agregaron a `backend/.env.example` las que importan en producción: `APP_BASE_URL`, `API_PUBLIC_URL`, `SUPER_ADMIN_KEY`, `SMTP_*_BACKUP`, `ALERTAS_ERRORES`, `VAPID_*`, `PUPPETEER_EXECUTABLE_PATH`, `CONTACTO_SECRETO`, `DB_ENCRYPT_KEY_PREVIOUS` y las de mantenimiento y pruebas.
- El `.env.example` de la raíz era del antiguo SCFI (`SCFI_EDITION`, `UPLOAD_MAX_MB`, que ya no se usan). Ahora solo remite a los ejemplos de `backend/`, `frontend/` y `mobile/`.
- **Tabla de IR 2027:** el 21-dic el SRI todavía no la había publicado. La de 2026 salió el 29-dic-2025; hay que volver a revisar la última semana de diciembre.
