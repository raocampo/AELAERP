# Asistente IA (servidor MCP) — comparación con Fiscalbase (2026-12-16)

## Análisis de fiscalbase.io

Se revisaron inicio, precios, facturación, recibidos/ATS, descarga masiva y agentes IA.

| Fiscalbase ofrece | AELA |
|---|---|
| 6 comprobantes SRI, POS, cierre de caja | Ya existe (más notas de venta, guías, liquidaciones) |
| Proforma → factura, cobros parciales, NC parcial | Ya existe (proformas, CxC, notas de crédito) |
| Reenviar factura, seguimiento de correo | Ya existe (correoEstado / reenvío) |
| Portal de clientes (PDF/XML) | Ya existe (comprobantes-publicos, por número de factura) |
| Recibidos: importar XML/ZIP/TXT | Ya existe (Buzón SRI, importar XML/ZIP) |
| ATS | Ya existe (y además F104/F101, contabilidad, nómina, activos fijos, bancos) |
| API + webhooks | API externa /api/ext/v1 (sin webhooks salientes) |
| **Servidor MCP para agentes de IA** | **No existía → implementado** |
| Descarga automática programada del SRI con contraseña guardada | No (decisión de seguridad pendiente, ver abajo) |

## Implementado: servidor MCP de solo lectura

- `POST /api/mcp` — Streamable HTTP sin sesión, JSON-RPC 2.0 con respuestas JSON
  (versiones 2025-06-18, 2025-03-26, 2024-11-05). `GET` → 405 con instrucciones.
- Autenticación: `Authorization: Bearer aela_mcp.<tenant base64url>.<48 hex>`; la clave
  dice el tenant y en la BD del tenant solo se guarda su SHA-256 (`mcp_tokens`, creada por
  applySchemaFixes y también al primer uso). Máx. 5 claves activas por usuario; 120 consultas/min por clave.
- Permisos: rol del dueño en la empresa de la clave (usuario_empresas si es otra empresa) + permisosExtra.
  `tools/list` solo muestra lo permitido.
- Herramientas (todas readOnlyHint): info_empresa, resumen_ventas, listar_facturas, estado_factura,
  buscar_clientes, cuentas_por_cobrar, buscar_productos, productos_stock_bajo, resumen_compras,
  compras_por_revisar (usa comprasFiltro → check del contador).
- Gestión: `GET/POST /api/mcp/claves`, `DELETE /api/mcp/claves/:id` (auditoría CREATE_CLAVE_IA).
- Frontend: Configuración → 🤖 Asistente IA (`/asistente-ia`): crear clave (se muestra una vez),
  configuración para Claude Code / Claude Desktop (mcp-remote) / Cursor-VS Code, ejemplos,
  claves activas con último uso y revocar. Ayuda: sección "Asistente IA".

Archivos: backend/utils/mcpTokens.js, backend/utils/mcpServidor.js, backend/routes/mcp.js,
backend/test/mcpServidor.test.js, app.js, scripts/applySchemaFixes.js,
frontend/src/components/AsistenteIA/*, App.jsx, Layout.jsx, AyudaSistema.jsx.

## Pruebas
- 6 pruebas unitarias (protocolo, permisos por rol, fechas, formato de claves); backend 322/322.
- Cliente MCP oficial (@modelcontextprotocol/sdk 1.32.2) contra AELA local: las 10 herramientas
  devuelven datos correctos (anuladas/rechazadas excluidas de ventas), revocar → 401.
- Navegador real: crear clave en la pantalla → usarla con el cliente MCP → revocar → 401; vista móvil OK.

## Pendiente / siguientes pasos
- Probar en producción con Claude Desktop / Claude Code reales.
- OAuth para conectar como "conector personalizado" de claude.ai / ChatGPT web (hoy: clave Bearer).
- ~~Fase 2: proformas y cobros con confirmación~~ → hecha el 2026-12-17 (ver abajo).
- Descarga automática programada del Buzón SRI guardando la clave del SRI cifrada: requiere decisión
  del dueño (riesgo de custodiar credenciales del SRI de los clientes).
- Webhooks salientes (factura autorizada/rechazada) para integradores.

## Fase 2 (2026-12-17): acciones con confirmación

- Clave con alcance: `permiteAcciones` (por defecto false = solo lectura). Se elige al crearla; badge en la lista.
- Herramientas nuevas (solo visibles con clave que lo permite + permiso del rol):
  - `preparar_proforma` (proformas.gestionar): cliente por cédula/RUC (o consumidor final / nombreCliente),
    ítems por código, código de barras o nombre (ambiguo → pide el código) o líneas libres con precio e IVA.
  - `preparar_cobro` (cxc.gestionar, plan ≠ lite, módulo contabilidad): factura por número o secuencial,
    monto (por defecto todo el saldo), efectivo / transferencia / tarjeta (banco por nombre o número de cuenta).
  - `confirmar_operacion` / `cancelar_operacion` por código (XXXX-XXXX).
- Preparar NO crea nada: guarda la operación PENDIENTE en `mcp_operaciones` (vence en 15 min) y devuelve el
  resumen + instrucción al asistente de pedir el “sí” explícito. Confirmar toma la fila con UPDATE … WHERE
  estado=PENDIENTE (una sola ejecución), revalida permisos y ejecuta con la MISMA lógica de las pantallas:
  `utils/proformas.js crearProforma` y `utils/cobrosCliente.js registrarCobroFactura` (extraídas de
  routes/proformas.js y routes/cxc.js, que ahora las usan). Solo la misma clave puede confirmar.
- Auditoría `IA_CREAR_PROFORMA` / `IA_REGISTRAR_COBRO`; observaciones del cobro con clave y código.
- Pantalla: casilla “Permitir acciones con confirmación”, ejemplos, pasos y tabla “Acciones del asistente”
  (`GET /api/mcp/operaciones`, estados Esperando / Confirmada / Cancelada / Venció / No se completó).

### Pruebas fase 2
- Unitarias: visibilidad por clave y rol, clave de solo lectura bloqueada, formato de código (backend 324/324).
- Cliente MCP oficial contra AELA local: preparar no crea; confirmar crea proforma PRF-001-000000001 ($14,50 con
  línea 0%, 15% y línea libre) y cobro REC con asiento; doble confirmación, cancelada, vencida, otra clave,
  exceso de saldo, transferencia sin banco y producto inexistente → rechazados con mensaje claro.
- Regresión de las pantallas: POST /api/proformas y POST /api/cxc/cobros responden igual que antes.
- Navegador: crear clave con acciones, badges y historial correctos.

## Fase 2b (2026-12-17): enviar proforma por correo y aprobar compras

- `preparar_envio_proforma` (proformas.gestionar): proforma por PRF-001-… o número; correo del cliente u otro
  (avisa si es distinto al registrado); valida el formato. Al confirmar usa `enviarProformaPorCorreo`
  (extraída de routes/proformas.js, que el botón de la pantalla también usa): mismo HTML y PDF adjunto.
- `preparar_proforma` acepta `enviarA`: al confirmar crea y envía; si el correo falla la proforma queda
  creada y se informa (no se deshace).
- `preparar_aprobacion_compras` (compras.gestionar, módulo compras): exige proveedor o fechas; resumen con
  facturas, total, IVA que se va a usar, período y proveedores. Guarda los **ids exactos**: al confirmar se
  aprueban solo esas (una factura que llegue después queda pendiente). Usa `aplicarCambioLote` (extraída de
  POST /api/compras/lote, que ahora la usa): nunca toca anuladas y solo cambia facturas a cédula.
- Auditoría `IA_ENVIAR_PROFORMA` / `IA_APROBAR_COMPRAS`; historial de la pantalla con los nuevos tipos.

### Pruebas fase 2b
- Cliente MCP oficial contra AELA local, con el envío de correo **simulado** (nada sale a internet):
  proforma creada y enviada con PDF (12 KB); reenvío a otro correo; sin correo / correo inválido / proforma
  inexistente → rechazados; aprobación de 20 compras de un proveedor y la factura llegada después sigue pendiente.
- Regresión de pantallas: POST /api/compras/lote (200 y 400 con tipo inválido) y POST /api/proformas/:id/enviar-email
  (200 y 404) igual que antes. Backend 324/324, frontend 43/43, build OK.

### Ideas siguientes
- Convertir proforma en factura (emisión ante el SRI: requiere decisión, es un comprobante tributario).
