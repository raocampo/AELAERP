# Piezas preparadas para integración coordinada

Estado: no conectado a los flujos, no publicado. Las rutas de caja, CxC y CxP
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
