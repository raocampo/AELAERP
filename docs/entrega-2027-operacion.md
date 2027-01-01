# Operación diaria: entrega local

Disponible en Medium, Pro y planes comerciales con módulos contratados. Cada
función exige además su módulo y permisos existentes. Lite conserva sus menús
y recibe 403 si intenta usar las nuevas consultas. No se alteran cupos.

## Facturas sin correo

En Facturación, «Sin correo» muestra pendientes con estado ERROR o sin
destinatario. La lista separa esos casos de los documentos sin registro de
envío, que podrían haberse enviado antes de incorporarse el seguimiento.
Excluye consumidor final, documentos anulados y no autorizados. Todas las
selecciones empiezan vacías. Puede revisar el destinatario y confirmar hasta
20 facturas; se usa el envío existente, una por una, con resultado por fila.
Cambiar el destinatario aquí no modifica la ficha del cliente.

`GET /api/facturas/sin-correo` acepta `desde`, `hasta`, `grupo`, `page` y `limit`
(1–50). Devuelve `data`, `total`, `pendientes`, `page` y `limit`. Los grupos son
ERROR, SIN_DESTINATARIO y SIN_REGISTRO. La consulta no envía correos.

Pruebas: PostgreSQL desechable, separación entre empresas, estados, fechas,
paginación, Lite y combo. Chrome local a 375 y 1280 px: sin selección inicial;
cancelar no envía; confirmar usa un envío simulado. Ningún correo real.
