# Facturas: Guardar sin firmar — 28-dic-2026

## Resultado

La pantalla de Nueva factura diferencia sus dos acciones:

- **Guardar sin firmar** registra la factura y el XML generado, mantiene `PENDIENTE_FIRMA` y no inicia firma, envío ni autorización SRI. La cola automática no procesa ese estado.
- **Firmar y enviar** conserva el procesamiento habitual. Una factura guardada puede procesarse después mediante la acción explícita de su detalle.

Los indicadores de espera y los mensajes de confirmación corresponden a la acción elegida. Se conserva la numeración y el registro de la venta existentes; no se introduce otro modelo de borrador.

## Contrato API

`POST /api/facturas` acepta `procesarSri`, booleano opcional. Con `false` guarda sin procesamiento SRI; con `true` habilita el procesamiento. Si se omite, conserva el comportamiento de POS, app e integraciones anteriores. Otros tipos, incluido el texto `"false"`, se rechazan con 400 antes de registrar la factura.

No se modifica el estado de documentos que ya estaban guardados, firmados o enviados.

## Comprobaciones

- 537 pruebas backend, 104 frontend y lint correctos.
- 20 pruebas de integración PostgreSQL correctas. La nueva prueba usa HTTP, sesión real y certificado de prueba disponible; comprueba persistencia, XML sin firma/autorización, cero invocaciones tras ejecutar la cola, idempotencia, datos inválidos y procesamiento posterior explícito.
- Chrome local: se accionaron ambos botones y se comprobaron sus peticiones false/true, con API simulada, sin errores JavaScript. Se omitió el Service Worker en ese arnés para interceptar las peticiones de la prueba.
- Build frontend correcto. Ninguna comprobación llamó al SRI ni envió correos reales.

## Publicación

Cambios preparados en la rama local `fix/revision-2026-12-28`; no publicados en producción. Se mantiene el encargo de no hacer push ni desplegar sin nueva autorización. Antes de publicar la rama completa siguen pendientes las comprobaciones de entorno y arranque indicadas en el seguimiento privado.
