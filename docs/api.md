# API principal

El [índice completo de prefijos y routers](api-prefijos.md) se genera desde la aplicación. Para regenerarlo: `node backend/scripts/generarIndiceApi.js`.

Las llamadas internas usan `Authorization: Bearer <token>` y, para un tenant externo, `X-Tenant-Slug` coherente con la sesión. Las descargas autenticadas de PDF pasan por la API y las mismas cabeceras.


## Autenticacion

- `GET /api/auth/bootstrap-status`
- `POST /api/auth/bootstrap`
- `POST /api/auth/login`
- `GET /api/auth/perfil`

## Configuracion del sistema

- `GET /api/configuracion-sistema`
- `PUT /api/configuracion-sistema`

Campos principales:
- `tipoSistema`
- `modoOperacion`
- `cajaDiariaHabilitada`
- `posHabilitado`
- `documentoPosDefault`
- `impresionAutoReciboPos`
- `impresoraKiosko`
- `inventarioHabilitado`
- `comprasHabilitadas`
- `contabilidadHabilitada`
- `retencionesHabilitadas`
- `liquidacionesHabilitadas`
- `atsHabilitado`

## Empresas

- `GET /api/empresas`
- `GET /api/empresas/mi-empresa`
- `GET /api/empresas/consultar-sri/:ruc`
- `GET /api/empresas/estadisticas`
- `POST /api/empresas`
- `PUT /api/empresas/:id`

## Usuarios

- `GET /api/usuarios`
- `POST /api/usuarios`
- `PUT /api/usuarios/:id`

## Clientes

- `GET /api/clientes`
- `POST /api/clientes`
- `PUT /api/clientes/:id`

## Productos e inventario

- `GET /api/productos`
- `POST /api/productos`
- `PUT /api/productos/:id`
- `GET /api/productos/importacion/plantilla`
- `POST /api/productos/importacion/excel`
- `POST /api/productos/importacion/xml`
- `POST /api/productos/importacion/autorizacion`
- `GET /api/inventario/resumen`
- `GET /api/inventario/movimientos`
- `POST /api/inventario/movimientos`
- Bajas de inventario (`/api/inventario/bajas`):
  - `GET /opciones`, `GET /productos?q=`
  - `GET /?anio=&estado=&justificacion=PENDIENTE|JUSTIFICADA`, `GET /reporte?anio=` (Excel)
  - `POST /` `{ fecha, causa, destino, descripcion, items: [{ productoId, cantidad, observacion }], cuentaGastoId, cuentaInventarioId, comparecientes y declaración opcionales }`
  - `GET /:id`, `GET /:id/acta` (PDF), `PUT /:id/justificacion`, `POST /:id/anular` `{ motivo, fecha? }`
  - `POST /:id/adjuntos` (multipart `archivo`, `tipo`), `GET|DELETE /adjuntos/:aid`

## Caja

- `GET /api/caja/resumen`
- `GET /api/caja/historial`
- `POST /api/caja/apertura`
- `POST /api/caja/movimientos`
- `POST /api/caja/cierre`

## Compras

IVA turístico (28-dic): `subtotal8` separa la base al 8% de `subtotal12` y `subtotal15`. Las compras de servicios turísticos no requieren que el comprador tenga Registro de Turismo: los requisitos corresponden al prestador. XML, registro manual, importación, conciliación y exportación conservan esa base.

- `GET /api/compras`
- `GET /api/compras/:id`
- `POST /api/compras`
- `POST /api/compras/:id/conciliar-xml`
- `POST /api/compras/importar/xml`
- `POST /api/compras/importar/autorizacion`

Notas:
- `GET /api/compras/:id` devuelve tambien proveedor maestro vinculado y retenciones no anuladas asociadas cuando existan.
- `POST /api/compras` valida los tamaños de los textos antes de iniciar la transacción. Si un dato excede el límite, responde `400` con `{ success: false, campo, mensaje }`, indicando el campo y el máximo admitido. No recorta datos fiscales. Límites: número del comprobante 17; autorización y clave de acceso 49; identificación del proveedor 20; razón social, nombre comercial y dirección 300 caracteres.
- Se mantiene la normalización existente: 15 dígitos juntos se guardan con guiones. Los números cortos ya admitidos se conservan como antes; el formato completo es `001-001-000000001`. Un secuencial con más de 9 dígitos en ese formato completo devuelve `400` por superar los 17 caracteres.
- Si la BD rechaza un texto con `P2000`, responde `400` con un mensaje legible, sin exponer la invocación de Prisma. Si Prisma no identifica la columna, se indica revisar los datos y, de persistir con datos válidos, el esquema de la empresa.

- `POST /api/compras/:id/conciliar-xml` requiere el permiso `compras.gestionar` y usa el XML guardado de la compra de la empresa activa. La solicitud no lleva importes. Valida la clave, el emisor, el número del comprobante y la correspondencia de las líneas.
- Devuelve `200` con `conciliada: true` cuando actualiza el registro o `conciliada: false` cuando ya coincide con el XML. Devuelve `404` si la compra no existe en la empresa activa y `409` cuando no puede conciliarse, con el motivo en `mensaje`.
- Corrige los importes del comprobante, el desglose de líneas y las formas de pago declaradas. Actualiza el asiento existente en la misma transacción y registra la operación en auditoría. Los pagos efectivos se gestionan en Cuentas por pagar.

## Proveedores

- `GET /api/proveedores`
- `GET /api/proveedores/buscar`
- `GET /api/proveedores/sri/:identificacion`
- `GET /api/proveedores/:id`
- `POST /api/proveedores`
- `PUT /api/proveedores/:id`

## Facturacion

IVA turístico: `POST /api/facturas` acepta `ivaPorcentaje: 8` para servicios del catálogo con `actividadTuristica`, tarifa habitual 15%, período oficial habilitado y Registro/LUAF vigentes por establecimiento y actividad. Valida antes de reservar secuencial, devuelve `400` si no corresponde y guarda `subtotal8`. Para `transporte_aereo` se requiere `fechaServicioTuristico` en cada línea; para las otras actividades la fecha corresponde a la emisión. Las notas de crédito conservan la tarifa de sus líneas originales.

`GET /api/configuracion-sistema` incluye `ivaTuristicoOpciones`, `periodosIvaTuristico`, `actividadesTuristicas`, `productosTuristicos` y `establecimientoSri`. `PUT /api/configuracion-sistema` (permiso `sistema.configurar`) guarda `ivaTuristicoOpciones: { establecimientos: [{ establecimiento, registroTurismo, luaf, desde, hasta, actividades }] }`. Fechas ISO, establecimiento de tres dígitos y actividades del catálogo. Los períodos/decretos son datos verificados del servidor; el cliente no puede habilitar fechas adicionales desde este PUT.

`POST/PUT /api/productos` admite `actividadTuristica` del catálogo, o vacío/null para «No aplica». Compras al 8% no requieren habilitación turística de la empresa compradora. Las fuentes y ejemplos están en [IVA turístico](plan-2026-12-28-iva-turistico.md).

- `GET /api/facturas`
- `POST /api/facturas`
- `GET /api/facturas/:id`
- `POST /api/facturas/:id/anular` `{ motivo, crearNC }` (autorizada en plazo: crearNC false = anular en el portal del SRI → SRI_PENDIENTE; fuera de plazo siempre NC)
- `POST /api/facturas/:id/confirmar-anulacion-sri` (SRI_PENDIENTE → SRI)
- `POST /api/facturas/:id/anular-con-nc` (SRI_PENDIENTE → NOTA_CREDITO, sin segundo reverso contable)
- `POST /api/facturas/:id/nota-credito`

## Notas de venta

- `GET /api/notas-venta`
- `POST /api/notas-venta`
- `GET /api/notas-venta/:id`
- `POST /api/notas-venta/:id/anular`

## Retenciones

- `GET /api/retenciones/catalogos/impuestos`
- `GET /api/retenciones`
- `GET /api/retenciones/compras/buscar`
- `GET /api/retenciones/compras/:compraId/preload`
- `POST /api/retenciones`
- `GET /api/retenciones/:id`
- `GET /api/retenciones/:id/pdf`
- `GET /api/retenciones/:id/xml`
- `POST /api/retenciones/:id/reenviar`
- `POST /api/retenciones/:id/anular`

Notas:
- `POST /api/retenciones` acepta `compraId` opcional para precargar proveedor y documento sustento desde una compra existente.
- Cuando una retencion se vincula a una compra, el backend sincroniza los acumulados `retencionIVA` y `retencionRenta` de esa compra.

## Liquidaciones

- `GET /api/liquidaciones`
- `POST /api/liquidaciones`
- `GET /api/liquidaciones/:id`
- `POST /api/liquidaciones/:id/anular`

## ATS

- `GET /api/ats/preview`
- `GET /api/ats/exportar`

## Contabilidad

- `GET /api/contabilidad/periodos`
- `POST /api/contabilidad/periodos`
- `PUT /api/contabilidad/periodos/:id`
- `GET /api/contabilidad/plan-cuentas`
- `POST /api/contabilidad/plan-cuentas`
- `PUT /api/contabilidad/plan-cuentas/:id`
- `DELETE /api/contabilidad/plan-cuentas/:id`
- `POST /api/contabilidad/importar-plan`
- `POST /api/contabilidad/plan-cuentas/semilla`
- `GET /api/contabilidad/asientos`
- `POST /api/contabilidad/asiento-inicial`
- `POST /api/contabilidad/asientos`
- `GET /api/contabilidad/asientos/:id`
- `PUT /api/contabilidad/asientos/:id`
- `POST /api/contabilidad/asientos/:id/cerrar`
- `POST /api/contabilidad/asientos/:id/anular`
- `GET /api/contabilidad/mayor/:cuentaId`
- `GET /api/contabilidad/mayorizacion`
- `GET /api/contabilidad/consultas/resumen`
- `GET /api/contabilidad/reportes/diario`
- `GET /api/contabilidad/reportes/mayor`
- `GET /api/contabilidad/reportes/estados`
- `GET /api/contabilidad/balance-comprobacion`
- `GET /api/contabilidad/estado-resultados`
- `GET /api/contabilidad/balance-general`

## Activos fijos

Plan Pro y módulo `contabilidadHabilitada`. `GET` exige `contabilidad.ver`; el resto, `contabilidad.gestionar`.

- `GET /api/activos-fijos/categorias`
- `POST /api/activos-fijos/categorias`
- `PUT /api/activos-fijos/categorias/:id`
- `DELETE /api/activos-fijos/categorias/:id` (solo sin activos)
- `POST /api/activos-fijos/categorias/predeterminadas`
- `GET /api/activos-fijos?estado=VIGENTES|ACTIVO|DEPRECIADO|BAJA|VENDIDO|TODOS&categoriaId=&q=`
- `GET /api/activos-fijos/exportar` (mismos filtros, Excel)
- `GET /api/activos-fijos/resumen`
- `GET /api/activos-fijos/compras-disponibles`
- `GET /api/activos-fijos/cuentas-sugeridas`
- `POST /api/activos-fijos` (`contabilizarAlta` + `cuentaContrapartidaId` para el asiento de alta)
- `GET /api/activos-fijos/:id` (incluye depreciaciones y proyección)
- `PUT /api/activos-fijos/:id`
- `DELETE /api/activos-fijos/:id` (solo sin movimientos contables)
- `GET /api/activos-fijos/:id/baja/calculo?tipo=BAJA|VENTA&valorVenta=&fecha=`
- `POST /api/activos-fijos/:id/baja` `{ tipo, fecha, motivo, valorVenta, cuentaContrapartidaId, cuentaGananciaId, cuentaPerdidaId, trasladarSuperavit (true), cuentaResultadosAcumuladosId, facturaVentaId, tarifaIvaVenta }`
- `GET /api/activos-fijos/facturas-venta?q=` (facturas autorizadas de los últimos 6 meses para vincular a la venta)
- `GET /api/activos-fijos/depreciacion/previa?periodo=AAAA-MM`
- `POST /api/activos-fijos/depreciacion/generar` `{ periodo }`
- `POST /api/activos-fijos/depreciacion/anular` `{ periodo }` (solo el último)
- `GET /api/activos-fijos/depreciacion/historial`
- `POST /api/activos-fijos/:id/ajustes` `{ tipo: MEJORA|REVALUACION|DETERIORO|REVERSION_DETERIORO, fecha, valor | nuevoValor, vidaRestanteMeses?, cuentaContrapartidaId?, descripcion? }`
- `POST /api/activos-fijos/ajustes/:ajusteId/anular` (solo el último ajuste del activo)
- `POST /api/activos-fijos/:id/traslados` `{ fecha, ubicacionNueva, responsableNuevo, motivo }`
- `GET /api/activos-fijos/:id/acta?movimientoId=` (PDF; sin movimiento, asignación vigente)
- `GET /api/activos-fijos/reporte-tributario?anio=&formato=xlsx`
- `GET /api/activos-fijos/por-codigo/:codigo` (código o URL del QR)
- `GET /api/activos-fijos/alertas?dias=30`
- `GET /api/activos-fijos/etiquetas?ids=1,2` (PDF; sin ids, los filtros del listado)
- `GET /api/activos-fijos/:id/hoja-vida` y `GET /api/activos-fijos/:id/acta-baja` (PDF)
- `POST /api/activos-fijos/:id/mantenimientos` `{ tipo: PREVENTIVO|CORRECTIVO|INSPECCION, fechaProgramada, descripcion, proveedor, responsable, costo }`
- `GET /api/activos-fijos/mantenimientos?estado=PENDIENTES|COMPLETADO|CANCELADO|TODOS`
- `POST /api/activos-fijos/mantenimientos/:mid/completar` `{ fechaRealizada, resultado: OK|OBSERVADO|REPARADO|FUERA_DE_SERVICIO, trabajoRealizado, costo, proveedor, contabilizar, cuentaGastoId, cuentaContrapartidaId }`
- `POST /api/activos-fijos/mantenimientos/:mid/estado` `{ estado: PROGRAMADO|EN_PROCESO|CANCELADO }`
- `POST /api/activos-fijos/:id/adjuntos` (multipart `archivo`, `tipo: FOTO|DOCUMENTO`, `descripcion`)
- `GET|DELETE /api/activos-fijos/adjuntos/:aid`, `POST /api/activos-fijos/adjuntos/:aid/principal`
- `GET /api/activos-fijos/tomas`, `POST /api/activos-fijos/tomas` `{ nombre, fecha, filtroUbicacion, filtroCategoriaId, responsable }`
- `GET /api/activos-fijos/tomas/:tid?formato=xlsx`
- `POST /api/activos-fijos/tomas/:tid/verificar` `{ lectura | itemId, resultado?, ubicacionEncontrada?, condicion?, observacion? }`
- `POST /api/activos-fijos/tomas/:tid/cerrar` `{ aplicarTraslados }` y `POST /api/activos-fijos/tomas/:tid/anular`
- `GET /api/activos-fijos/importacion/plantilla`
- `POST /api/activos-fijos/importacion?confirmar=1` (multipart `archivo`; sin confirmar, vista previa)
- `GET /api/declaraciones/utilidades-no-distribuidas?anio=&saldoUtilidades=&dividendosDistribuidos=&utilidadesCapitalizadas=&montoRestringido=`

## Herramientas públicas de la página web

Sin autenticación, con límite por IP (`routes/herramientasPublicas.js`):

- `GET /api/herramientas/ruc/:ruc`
- `GET /api/herramientas/comprobante/:clave`, `GET .../:clave/xml`, `GET .../:clave/pdf` (facturas)
- `POST /api/herramientas/xml-a-pdf` (multipart `archivo`)
- `GET /api/herramientas/retenciones`

## Notas

- Todas las rutas protegidas usan JWT Bearer.
- Las rutas avanzadas pueden quedar bloqueadas por:
  - rol
  - tipo de sistema
  - modulo deshabilitado

## Facturas


`POST /api/facturas`: `procesarSri` es un booleano opcional (predeterminado `true`). Con `false`, registra la factura en `PENDIENTE_FIRMA` y no ejecuta firma ni envío SRI. Con `true` u omitiendo el campo, conserva el procesamiento habitual. Se rechazan tipos distintos de booleano. El guardado sin firma no entra en la cola automática; su procesamiento posterior requiere una acción explícita.


## Respuestas operativas y permisos de proformas

Los fallos operativos esperados usan responderErrorPublico(res, estado, cuerpo): conservan el mensaje público, codigo y data. Las excepciones y respuestas internas no marcadas mantienen un mensaje genérico y registran el detalle en el servidor. La marca es interna del servidor; no puede enviarla el cliente en el cuerpo HTTP. Los mensajes y datos marcados deben construirse con información apta para el usuario, sin errores de Prisma, credenciales ni trazas.

Las escrituras de proformas requieren proformas.gestionar, excepto `POST /api/proformas/:id/anular` (proformas.anular) y `POST /api/proformas/:id/marcar-convertida` (proformas.convertir). Se admiten permisos adicionales. Emitir la factura sigue requiriendo facturacion.emitir; la pantalla ofrece la conversión cuando el usuario tiene ambos permisos.

Véase el [retorno de PayPhone](retorno-payphone.md) para el comportamiento GET/POST del aviso y las validaciones de publicación pendientes.
# Diagnóstico del navegador (2027)

Kardex: `GET /api/kardex/:id` con `desde`, `hasta`, `formato=xlsx|pdf`.
[Criterios de valoración y saldos](entrega-2027-kardex.md).

Ficha del proveedor y bancarización: `GET/PUT /api/perfil-proveedor/:id`,
`GET/PUT /api/bancarizacion` y `POST /api/bancarizacion/consulta`.
Alcance por empresa, permisos y campos en
[proveedores y bancarización](entrega-2027-proveedores-bancarizacion.md).

Consultas de operación avanzada: `GET /api/facturas/sin-correo`,
`GET /api/operacion/stock-minimo`, `GET /api/operacion/primeros-pasos` y
`GET /api/control-tributario`. Requieren sesión, empresa, plan, módulo y permiso
según la función. Parámetros, exportaciones y límites en
[operación diaria](entrega-2027-operacion.md). No envían ni modifican comprobantes.

`POST /api/errores-cliente`: sin sesión, máximo 8 KB y 30 solicitudes por IP
en diez minutos. Devuelve 204. Solo acepta códigos técnicos de error, módulo y
ubicaciones de recursos; descarta texto libre. No asociar su contenido público
a una empresa autenticada.

`GET /api/super-admin/errores`: conserva `data` y agrega `navegador`, con registros
agrupados desde el último reinicio. Requiere la clave administrativa existente.

## Cierre de caja

En todos los planes, con caja diaria habilitada.

- `POST /api/caja/cierre` exige `arqueo` (`{ billete10: 1, moneda50: 1 }`); el
  servidor suma y usa ese total. Se envía una sola vez: no hay recuento ni ajuste.
- Con la caja abierta, `resumen.totalEsperado` llega en `null`.
- Una caja cerrada no admite movimientos en efectivo (responde 400, también en
  ventas, cobros, pagos y anulaciones de ese día). Los pagos no monetarios se
  registran en el documento y no se anotan en la caja cerrada.
- Un faltante queda por cobrar a quien abrió la caja, con su asiento.
- `GET /api/caja/faltantes`: faltantes con saldo y sobrantes.
- `POST /api/caja/faltantes/:id/pagos` (`forma` `EFECTIVO` o `ROL`, `monto`,
  `respaldo`). Permiso `contabilidad.gestionar`.
- `GET /api/caja/:id/acta.pdf`: acta del arqueo.

## Estado de cuenta: archivo y correo

Disponible en Medium, Pro y combos. Usa la misma consulta que la pantalla; en
clientes solo incluye facturas autorizadas.

- `GET /api/cxc/reporte/estado-cuenta/exportar?clienteId&formato=pdf|xlsx&soloConSaldo=1` (`cxc.ver`)
- `GET /api/cxp/reporte/estado-cuenta/exportar?proveedorId&formato=…` (`cxp.ver`)
- `POST /api/cxc/reporte/estado-cuenta/enviar` (`cxc.gestionar`): `clienteId`,
  `email`, `soloConSaldo`, `confirmado: true`.

## Compras: vencimiento y anticipo a proveedor

- `POST /api/compras` acepta `condicionPago` (`CONTADO` o `CREDITO`) y
  `fechaVencimiento`. Sin ellos se usa el plazo declarado en el comprobante.
- `PATCH /api/cxp/compras/:compraId/vencimiento` (`cxp.gestionar`).
- `GET /api/cxp/reporte/antiguedad` cuenta los días desde el vencimiento cuando
  existe y agrega el rango `por_vencer`.
- `POST /api/cxp/pagos` con `metodoPago: "anticipo"` y `anticipoId` aplica el
  saldo de un anticipo del mismo proveedor. Anular el pago lo devuelve.

## Anticipo de cliente en notas de venta

`POST` y `PUT /api/notas-venta` aceptan una línea de pago con `anticipoId`
(anticipo del mismo cliente). No mueve caja ni bancos; el saldo vuelve al
anular o editar la nota.
