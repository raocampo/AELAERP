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

## Stock mínimo

Desde el panel se abre el listado completo y su Excel. Incluye productos
inventariables activos con mínimo mayor que cero y existencia menor o igual a
ese mínimo; los negativos se presentan aparte, aunque no tengan mínimo.
`GET /api/operacion/stock-minimo` devuelve `data.filas`, `total`, `negativos` y
una firma de las cantidades. `formato=xlsx` descarga el listado completo.

El servidor revisa las bases principal y de tenants activos cada hora. Stock se
evalúa una vez al día, a partir de las 07:00 de Ecuador. No corre durante
mantenimiento ni en pruebas. `DESACTIVAR_AVISOS_OPERACION=1` lo desactiva;
`AVISOS_STOCK_CORREO=on` habilita correo (apagado por defecto). Solo destinatarios
con permiso de inventario; la clave de la notificación evita repetir una misma
combinación de productos y cantidades. Se omiten licencias vencidas.

Pruebas PostgreSQL: mínimos, negativos, inactivos, servicios, otra empresa,
lectura del Excel y deduplicación de avisos. Ningún correo real.

## Primeros pasos

El panel muestra una lista plegable al administrador con permiso de
configuración. Se calcula desde emisor, productos y documentos existentes;
desaparece al completarse. Firma y ambiente de pruebas se omiten para Negocio
Popular. No devuelve archivos de certificado ni claves.
`GET /api/operacion/primeros-pasos` requiere `sistema.configurar` y operación
avanzada. No crea datos iniciales ni cambia el ambiente del SRI.
