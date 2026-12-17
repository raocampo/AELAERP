# Asistente IA: convertir proforma en factura con confirmación (2026-12-17)

Continúa `pendientes-2026-12-16-asistente-ia-mcp.md` (fases 1, 2 y 2b).

## Qué se hizo

- Nueva herramienta MCP `preparar_factura_desde_proforma` (tipo `FACTURA_PROFORMA`). Emite una **factura
  electrónica real** (firma + envío al SRI) a partir de una proforma, con una sola forma de pago por el total:
  - `efectivo` (01), `transferencia` (20, uid TRF + cuenta bancaria), `tarjeta_credito` (19) / `tarjeta_debito` (16)
    con cuenta bancaria, `credito` (20 con `plazoDias` 1–365). Mismos códigos/uid que FormFactura.
  - Opcionales: `email` (por defecto el de la proforma) y `placa` (obligatoria en empresas de transporte comercial).
- Requiere **los dos** permisos `facturacion.emitir` y `proformas.convertir` (admin, supervisor, facturador; el cajero
  y la secretaria no la ven). Nuevo flag `todosLosPermisos` en las herramientas; `permite()` acepta una lista (todos).
  Módulo de facturación habilitado, configuración SRI, no Negocio Popular y firma electrónica cargada.
- Bloqueos al preparar (antes de consumir un número de factura):
  - consumidor final por más de $50;
  - cédula/RUC con longitud incorrecta;
  - stock insuficiente de productos inventariables (salvo `permitirStockNegativo`, que pasa a advertencia);
  - proforma convertida o anulada.
- Resumen: ambiente SRI (**PRODUCCIÓN — con validez tributaria** o PRUEBAS), punto de emisión, cliente, líneas,
  totales, forma de pago, fecha, correo de la factura y advertencias (proforma vencida, total recalculado distinto,
  sin correo, stock negativo).
- Al confirmar:
  1. Se **toma la proforma de forma atómica** (UPDATE condicional a CONVERTIDA) y solo si no cambió desde que se
     preparó (`updatedAt` guardado como texto). Si cambió → "prepárala de nuevo".
  2. Se emite con `emitirFacturaVenta` (la misma función que POST /api/facturas) con `idempotencyKey`
     `mcp-<empresa>-<código>`: un código jamás genera dos facturas.
  3. Si la emisión falla, la proforma vuelve a su estado y `updatedAt` originales (se puede reintentar).
  4. Se enlaza con `vincularFacturaAProforma` (facturaId + vendedor + comisión "al facturar"), la misma que usa
     POST /api/proformas/:id/marcar-convertida.
  5. Auditoría `IA_FACTURAR_PROFORMA` (más el CREATE normal de la factura) e historial en la pantalla.
- `ctx.tenantSlug` (desde la clave) para el procesamiento SRI en segundo plano por tenant.

## Refactors (sin cambio de comportamiento)

- `routes/facturas.js`: el cuerpo de POST `/` pasó a `emitirFacturaVenta({ empresaId, usuario, tenantSlug, req, datos })`,
  exportada. Lanza errores con `.status` (400 para validaciones, IVA, teléfono, P2000, stock); devuelve
  `{ factura, yaExistia }`. La ruta responde igual: 201 / 200 (idempotente) / 400 / 500.
- `utils/proformas.js`: `vincularFacturaAProforma`; `routes/proformas.js` la usa.
- `utils/mcpAcciones.js`: `resolverBanco` compartido entre cobros y facturas.

## Pruebas

- Cliente MCP oficial contra AELA local con **SRI y correo simulados** (firma/envío/autorización reemplazados;
  nada salió a internet, solo ambiente 1):
  - consumidor final > $50 y stock insuficiente → rechazados sin crear nada;
  - transferencia sin cuenta → lista las cuentas;
  - caso feliz: factura 001-001-000000001 por $14.95, pago TRF con banco, proforma CONVERTIDA y enlazada,
    stock 50 → 46, caja VENTA_FACTURA no efectivo;
  - mismo código otra vez → "ya fue confirmada"; misma proforma otra vez → "ya fue convertida";
  - proforma editada después de preparar → no factura;
  - falla de emisión al confirmar (stock en 0) → proforma restaurada; reintento a crédito 30 días OK.
- Regresión de pantallas: POST /api/facturas 201, repetición idempotente 200, cédula de 9 dígitos 400,
  sin detalles 400; marcar-convertida 200.
- Backend 325/325 (nuevo test de permisos), frontend 43/43, lint y build OK.

## Observaciones

- **Corregido (mismo día, a pedido del usuario): salto de numeración.** Antes el secuencial se reservaba fuera de
  la transacción; si la venta fallaba después (stock insuficiente, dato demasiado largo) el número se perdía.
  Ahora `emitirFacturaVenta` reserva el secuencial, genera clave de acceso y XML **dentro** de la misma transacción
  que crea la factura y mueve inventario/caja/bancos: el ROLLBACK devuelve el número. El incremento sigue atómico
  (bloqueo de fila en `puntos_emision`): ventas simultáneas del mismo punto se ordenan; la transacción tiene
  `maxWait 10 s / timeout 30 s` para esa espera.
  - Prueba real (POST /api/facturas, base temporal): venta OK → falla por stock → venta OK da 001 y 002; luego
    12 ventas simultáneas con 4 fallas intercaladas → números 1 a 10 consecutivos, sin repetidos ni huecos, el
    contador del punto de emisión = 10 e inventario correcto. En el flujo del asistente el reintento tras la falla
    ahora sale 002 (antes 003). Backend 326/326.
  - Las otras emisiones (notas de venta, etc.) calculan el número sin reservarlo antes, así que no tenían este problema.
- **Corregido (mismo día, a pedido del usuario):** `utils/formasPago.js` → `FORMA_PAGO_DESC` (texto de la forma de
  pago en el RIDE) tenía 16/17/18/19 corridos (16 decía crédito, 19 prepago) y 01 decía "EFECTIVO". Ahora sigue la
  Tabla 24 oficial: 01 sin utilización del sistema financiero, 15 compensación de deudas, 16 tarjeta de débito,
  17 dinero electrónico, 18 tarjeta prepago, 19 tarjeta de crédito, 20 otros con utilización del sistema financiero,
  21 endoso de títulos (se quitaron 02/03, que ya no existen en la tabla). El código del XML nunca estuvo mal;
  solo el texto impreso. Test nuevo en `test/pagosVenta.test.js`; RIDE de prueba revisado visualmente.
  Los PDF ya generados de facturas anteriores conservan el texto viejo; los nuevos salen bien.

## Pendiente para el usuario

- Probar con Claude Desktop/Code contra producción: preparar y facturar una proforma pequeña propia.
