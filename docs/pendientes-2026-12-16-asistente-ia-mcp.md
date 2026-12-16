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
- Fase 2 opcional: herramientas que escriben (crear proforma, registrar cobro) con confirmación.
- Descarga automática programada del Buzón SRI guardando la clave del SRI cifrada: requiere decisión
  del dueño (riesgo de custodiar credenciales del SRI de los clientes).
- Webhooks salientes (factura autorizada/rechazada) para integradores.
