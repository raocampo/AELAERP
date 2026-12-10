# Compras con cuatro decimales y conciliación desde XML

Sesión del 10 de diciembre de 2026.

## Implementado y desplegado

- `608be01` conserva la precisión del costo unitario al registrar una compra desde archivo XML o autorización SRI. Mientras se mantengan los datos monetarios de las líneas, el formulario y el servidor usan los importes del comprobante. Si se editan, se aplica el cálculo de Compras. El costo unitario se muestra con cuatro decimales en el detalle.
- `fd28c91` agrega **Conciliar con XML** al detalle de una factura activa con XML guardado. Recupera los subtotales, el descuento, el IVA, el total y las formas de pago declaradas. Si hay un asiento, ajusta sus importes en la misma transacción y conserva su número. La conciliación conserva los vínculos de productos y movimientos de inventario y se puede repetir sin duplicar el ajuste.
- Si el asiento o el período contable está cerrado o bloqueado, la conciliación se detiene. Si cambian los importes y hay pagos efectivos, retenciones activas o movimientos de caja vinculados, el caso requiere revisión contable.
- Ambos commits se publicaron en `main`. GitHub Actions, Railway y los dos proyectos de Vercel confirmaron el despliegue de la conciliación. La verificación local de este último cambio incluyó 293 pruebas de backend, 31 de frontend, lint y compilación.

## Diagnóstico verificado

El PDF y el XML recuperado por autorización del SRI coincidieron. En la compra registrada antes de la corrección, tres subtotales de línea quedaron un centavo por debajo del comprobante. La base y el IVA del emisor se redondearon para su presentación por separado. Para conciliar, se conserva el total declarado por el emisor, que se obtuvo con los valores de mayor precisión.

| Importe | Registro observado (USD) | PDF y XML autorizado (USD) |
| --- | ---: | ---: |
| Base gravada al 15 % | 25,56 | 25,59 |
| Descuento | 2,44 | 2,42 |
| IVA | 3,83 | 3,84 |
| Total | 29,39 | 29,42 |
| Forma de pago 20 | 29,40 | 29,42 |

Los datos identificadores del comprobante y el PDF están en la conversación de soporte del 10 de diciembre.

## Pendiente operativo en producción

- [ ] Abrir el comprobante del caso con una sesión autorizada de la empresa y ejecutar **Conciliar con XML** en el detalle. La sesión de desarrollo no tuvo acceso al registro de producción y la conciliación del caso aún no se ha ejecutado.
- [ ] Comparar, tras recargar, los importes y la forma de pago con la columna del comprobante. Verificar los tres subtotales de línea, el número y el saldo del asiento existente y los movimientos de inventario asociados.
- [ ] Si el sistema devuelve un bloqueo, registrar el motivo y revisar el asiento, el período o los documentos vinculados antes de ajustar la compra. Una vez verificada, cerrar el pendiente con el resultado.

[Documentación funcional](modulos.md#compras) · [Contrato API](api.md#compras)
