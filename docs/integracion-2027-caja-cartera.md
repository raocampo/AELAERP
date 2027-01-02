# Piezas preparadas para integración coordinada

Estado: arqueo y estados de cuenta conectados (1-ene, noche); no publicado. Las rutas de caja, CxC y CxP
están reservadas a la sesión principal por el encargo del 1 de enero.

## Arqueo

`utils/arqueoCaja.js` valida denominaciones y cuenta en centavos. Hay un
componente `ArqueoDenominaciones` reutilizable; no aparece aún en Caja Diaria.
Pruebas: 11,50, piezas distintas de un dólar, cantidades inválidas, diferencia
de un centavo y conservación inmutable del conteo inicial al recuento.

Integración necesaria:

1. Agregar `cajas_diarias.arqueoCierre` JSONB opcional al schema, una migración
   idempotente y applySchemaFixes. No se ha ejecutado ni incluido esa migración
   mientras la integración está reservada.
2. Calcular el esperado **solo de efectivo en el servidor**, nunca tomarlo del
   cuerpo del cliente. Pasar ese resultado, actor de sesión y fecha del servidor
   a `iniciarArqueo`. Usar `original.total` como montoCierreReal; sin detalle,
   conservar el cierre anterior y sus clientes móviles.
3. Mostrar cerrado con diferencia, exigir motivo, imprimir denominaciones y
   alertar al cajero/administrador mientras no cuadre. No permitir descartar el
   aviso. No impedir abrir al día siguiente.
4. Conciliar en transacción con bloqueo del cierre: recuento o movimiento
   faltante por la ruta existente. Conservar original, usuario, fecha, motivo e
   historial de revisiones. El ayudante puro no guarda ni concilia por sí solo.

## Estados de cuenta

Pieza preparada en `utils/estadoCuentaExportar.js`: genera PDF A4, Excel y un
mensaje de correo sin enviarlo. Recibe exclusivamente el resultado validado de
la consulta del servidor. No acepta datos del cliente como fuente de saldos ni
recalcula cifras; conserva saldoPendiente y evita descontar abonos dos veces.
El envío preparado exige cliente, destinatario válido y confirmación explícita.

Hay pruebas de saldo total/solo con saldo, lectura real del Excel, PDF y
rechazo de envío sin confirmar. Falta conectar estas piezas a las rutas y
pantallas reservadas, con pruebas PostgreSQL del saldo frente al reporte real.

Antes de crear PDF, Excel y envío, reutilizar el resultado exacto de los
reportes actuales: facturas/cobros para CxC y compras/pagos para CxP, incluyendo
notaCredito y saldoPendiente. La consulta de CxC toma solamente AUTORIZADO;
las históricas quedan fuera. Se informó y no se alteraron sus cifras.

Extraer la consulta a un ayudante compartido con la sesión principal, sin
duplicarla. Agregar PDF A4 con Noto Sans, Excel, selector solo con saldo/todo y
fecha de corte coherente para documentos, abonos y notas de crédito. El envío
al cliente requiere destinatario editable y confirmación; el proveedor no
incorpora envío. Requiere pruebas de saldo, antigüedad, pagos posteriores al
corte, alcance por empresa y exclusión de notas de venta a crédito.

## Segunda parte: cartera, compras y anticipos

- Estado de cuenta en PDF, Excel y correo (solo lectura permitida para las descargas).
- Columnas nuevas: `facturas_compra.condicionPago`, `facturas_compra.fechaVencimiento`,
  `pagos_proveedor.anticipoId` (migraciones `20270105…` y `20270106…` y `applySchemaFixes`).
- Anticipo a proveedor como forma de pago y anticipo de cliente en notas de venta.
- Ventanas de impresión sin código en línea. La CSP sigue en modo informe.
