# Modulos

## Autenticacion y usuarios

- login por usuario o correo
- bootstrap inicial si no existen usuarios
- roles:
  - administrador
  - supervisor
  - contador / financiero
  - facturador
  - operador

## Empresas

- gestion de empresas en modo multiempresa
- consulta de RUC en SRI
- configuracion inicial por empresa

## Configuracion SRI

Incluye:
- datos del emisor
- ambiente
- establecimiento
- punto de emision
- certificado
- datos tributarios

No incluye:
- planes del sistema
- caja
- POS
- inventario

## Configuracion del sistema

Permite definir:
- tipo de sistema: `lite`, `medium` o `pro`
- modo operativo: `monoempresa` o `multiempresa`
- caja diaria
- POS
- inventario
- compras
- contabilidad
- retenciones
- liquidaciones
- ATS
- talento humano (RRHH) — disponible desde Medium

## Navegacion — Sidebar

El sidebar usa un diseño de grupos colapsables:

- **Items independientes** (siempre visibles): Dashboard, POS
- **Ventas**: Facturas, Notas de Venta, Caja Diaria, Notas de Debito, Guias de Remision
- **Compras**: Compras, Buzon SRI
- **Inventario**: Productos, Control de Inventario
- **Clientes y Proveedores**: Clientes, Proveedores
- **Tributario**: Retenciones, Liquidaciones, ATS, Declaraciones, Reportes Tributarios
- **Contabilidad**: Contabilidad, Bancos
- **Talento Humano**: Resumen, Empleados, Departamentos, Cargos, Nomina, Ausencias
- **Configuracion**: Config SRI, Config Sistema, Utilidades, Sucursales y Puntos de Venta
- **Administracion**: Usuarios, Empresas

Items bloqueados por plan o modulo desactivado muestran un candado visual. El grupo activo se abre automaticamente al navegar.

## Sucursales y Puntos de Venta

- Sucursal = local fisico de la empresa (establecimiento SRI, ej. "001", "002")
- Punto de Venta/Caja = caja registradora dentro de una sucursal (punto de emision SRI)
- CRUD en Configuracion > Sucursales y Puntos de Venta (permiso `sucursales.gestionar`)
- selector de punto de venta activo en POS, Facturacion y Guias de Remision (oculto si la empresa solo tiene 1)
- cada documento SRI (facturas, NC, ND, retenciones, liquidaciones) numera de forma independiente por establecimiento+puntoEmision
- pendiente (fases futuras): caja diaria independiente por punto de venta, stock independiente por sucursal, reportes por sucursal — ver `docs/pendientes-2026-07-24.md`

## Facturacion

- emision de facturas
- consulta y detalle
- integracion con configuracion SRI
- asientos automaticos al autorizar
- **anulación** (Res. NAC-DGERCGC25-00000014/17): una factura autorizada se anula en el portal del SRI hasta el día 7 del mes siguiente (el lunes si cae en fin de semana) o con nota de crédito; después solo con nota de crédito; consumidor final, ninguna de las dos. La nota de crédito **no anula** la factura ante el SRI: la factura se sigue declarando como venta y la NC se resta en su mes. La anulación en el portal se confirma en AELA ("Confirmar anulación en el SRI"); mientras no se confirme, cuenta como venta vigente. Modo guardado en `facturas.anulacionModo` (NO_AUTORIZADA, NOTA_CREDITO, SRI_PENDIENTE, SRI)
- listado paginado (`GET /api/facturas?page=&limit=`, 10 a 200, 50 por defecto); el resumen suma todo lo filtrado
- **importar históricas**: Excel, XML del SRI (sueltos o ZIP, con o sin el sobre de autorización) y claves de acceso / `.txt` del SRI (AELA descarga cada XML). Sin límite de fecha, para negocios que facturan en el portal del SRI; solo facturas autorizadas con el RUC de la empresa, sin duplicados, con cliente y asiento

## Restaurante

- módulo activable por empresa (`restauranteHabilitado`); en el menú lateral tiene su propio grupo «Restaurante» (desde el 2026-12-20; antes Mesas, Cocina y Reportes aparecían sueltos debajo de Dashboard)
- mesas y comandas, vista de cocina, reportes, menú digital por QR (`/menu/:slug/:empresaId`); los platos del menú se marcan en Productos («visible en el menú»)

## Equipos y Servicio Técnico

- módulo activable por empresa; detalle en `plan-2026-12-17-modulo-equipos-servicio-tecnico.md` y los documentos `pendientes-2026-12-18-*` y `pendientes-2026-12-19-*`
- equipos por IMEI o serie (o código interno `SS-…` si no tienen), historial y garantías
- IMEI en compras (incluido el buzón del SRI), factura, nota de venta, POS y bajas de inventario por unidad
- taller: órdenes de servicio, orden impresa (A4 en dos medias hojas, A5 por copia o las dos copias en una sola hoja A5; se elige al imprimir) con QR a la página pública `/estado-orden/...`, etiqueta adhesiva Code 128, fotos, repuestos por bodega, WhatsApp con vista previa, informe de garantía, cobro en el POS
- clave de desbloqueo cifrada: PIN/contraseña o patrón dibujado en una cuadrícula 3×3 (`PATRON:1-5-9-6`)
- anticipo del cliente al recibir el equipo o después: se aplica solo al cobrar la orden (forma de pago SRI 15, compensación) y se puede devolver desde la orden; ver `pendientes-2026-12-20-equipos-anticipo-a5-tecnicos.md`
- servicio y repuestos: búsqueda en productos con stock, estado por repuesto (en bodega / sin stock / no registrado), «precio por confirmar», pedidos de bodega (solicitado → pedido → llegó), página `/servicio-tecnico/repuestos`; costo cotizado desde la recepción con «el cliente aceptó»
- presupuesto detallado: WhatsApp, PDF con firma de aceptación y detalle en la página pública, donde el cliente lo aprueba o rechaza; no se envía sin ítems ni valor
- trade-in y reacondicionamiento; mantenimiento preventivo; reportes (`/api/equipos-reportes`), incluido el rendimiento por técnico

## Notificaciones

- campana en la barra superior (`/api/notificaciones`), una fila por destinatario
- hoy avisa: repuestos por entregar o por pedir (a bodega), repuesto que llegó (técnico y recepción), orden asignada (técnico)

## Anticipos de clientes

- se registran en Cuentas por Cobrar → Anticipos o al recibir un equipo en el taller
- se aplican al facturar desde «saldo a favor» del POS y de la factura (forma de pago SRI 15, compensación), en cualquier empresa Medium/Pro
- ligados al cliente; por transferencia, tarjeta o cheque, a su cuenta bancaria (asiento con la cuenta del banco y movimiento en el Libro de Bancos)

## Notas de venta

- documento operativo para escenarios compatibles con Lite
- ideal para operacion simplificada

## Caja diaria

- apertura
- movimientos manuales
- ingresos y egresos
- resumen del dia
- cierre y diferencias

## POS

- venta rapida
- uso del catalogo de productos
- integra caja e inventario
- lectura por codigo de barras usando `codigoPrincipal` o `codigoAuxiliar`
- busqueda manual por nombre o codigo

## Inventario

- productos inventariables
- control de stock
- movimientos automaticos desde ventas
- soporte opcional de stock negativo
- plantilla Excel para carga masiva
- importacion desde Excel o archivos compatibles
- importacion desde XML de compra
- importacion desde clave de acceso / autorizacion SRI cuando el XML autorizado este disponible
- etiquetas de producto con codigo de barras (Code128), impresion en la termica ESC/POS ya configurada
- lectura de codigo de barras (pistola) en POS, Facturacion y Compras
- **bajas de inventario** (`/inventario/bajas`): destrucción o donación de mercadería con numeración `BI-#####`, descuento de stock (movimiento `BAJA`), asiento Debe gasto / Haber inventario al costo, acta en PDF, documentos de respaldo y reporte anual. Registra los datos de la declaración juramentada (representante legal, bodeguero y contador ante notario o juez) que exige el art. 28 num. 8 RLRTI y la Circular NAC-DGECCGC26-00000006 para que la pérdida sea deducible; sin plazo hasta el 31 de diciembre. Mientras falte, la baja figura como pendiente (no deducible). Permiso propio inventario.bajas (incluye contador y asistente de contabilidad)

## Compras

- registro formal de facturas de compra
- maestro de proveedores separado y reutilizable desde compras
- listado de compras con filtros por proveedor, fecha y numero
- detalle individual de compra con cabecera, totales, pagos y lineas registradas
- detalle con retenciones vinculadas y acceso directo para emitirlas
- precarga desde XML
- precarga desde clave de acceso / autorizacion del SRI
- las compras importadas conservan la precisión del precio unitario. Si se mantienen los datos monetarios de las líneas, el formulario y el registro respetan los importes del XML, incluidos los redondeos del emisor.
- **Conciliar con XML** permite restaurar el desglose, los importes y las formas de pago del comprobante guardado. Actualiza el asiento existente en la misma transacción y conserva el inventario aplicado. Si cambian los importes y hay pagos efectivos, retenciones o movimientos de caja vinculados, la compra requiere revisión contable.
- creacion automatica de productos faltantes
- actualizacion opcional de costos en productos existentes
- entrada opcional a inventario desde la compra
- egreso opcional de caja desde la compra
- restriccion en AELA Lite desde frontend y backend
- items de regalo/combo del proveedor a $0.00 (prefijo configurable, ej. "P-", "OBQ-") se suman al stock del producto real en vez de crear uno nuevo
- si el item a $0.00 no matchea con ningun producto de la misma factura, queda en "Obsequios pendientes" para asignar, ignorar o crear el producto manualmente

## Proveedores

- maestro de proveedores separado del encabezado de compras
- consulta opcional al SRI para precarga de datos
- activacion y desactivacion de proveedores
- busqueda rapida desde el formulario de compras
- vinculacion opcional entre la compra registrada y el proveedor maestro

## Retenciones

- emision y consulta
- busqueda de compras para precargar proveedor y documento sustento
- vinculacion opcional con compras para acumular retencion IVA y renta en la factura registrada
- bloqueable por configuracion del sistema

## Liquidaciones de compra

- emision y consulta
- bloqueable por configuracion del sistema

## ATS

- vista previa
- exportacion
- bloqueable por configuracion del sistema

## Contabilidad

- periodos contables
- plan de cuentas editable
- plan de cuentas base AELA
- asientos manuales
- asiento inicial
- mayor
- mayorizacion
- balance de comprobacion
- estado de resultados
- balance general

## Activos Fijos

Ruta `/activos-fijos` (menú Contabilidad). Plan Pro, módulo `contabilidadHabilitada`; ver con `contabilidad.ver`, registrar con `contabilidad.gestionar`.

- **Categorías**: vida útil en años, % de valor residual, si se deprecia (terrenos no) y sus tres cuentas: activo, depreciación acumulada y gasto. El botón "Crear categorías predeterminadas" crea Terrenos, Edificios (20 años), Maquinaria y Equipo (10), Muebles y Enseres (10), Vehículos (5) y Equipos de Cómputo (3), las vidas útiles máximas del art. 28 del Reglamento a la LRTI. Toma las cuentas del plan base de AELA (crea las que faltan bajo 1.2.01 / 1.2.02, sin renombrar ninguna existente) o del plan Supercias (solo usa las existentes).
- **Activos**: ficha con código automático `AF-00001`, categoría, marca, modelo, serie, ubicación, responsable, centro de costo, proveedor, factura y compra vinculada (las compras con tipo de gasto Activo Fijo precargan proveedor, fecha y base sin IVA).
- **Origen del alta**:
  - Adquisición nueva: puede generar el asiento Debe cuenta del activo / Haber contrapartida (caja, banco, CxP).
  - Compra ya registrada: sin asiento, salvo que la compra se haya contabilizado como gasto y se quiera reclasificar.
  - Saldo inicial: activos que ya estaban en libros; nunca genera asiento y admite la depreciación acumulada previa.
- **Depreciación**: línea recta mensual sobre costo − valor residual; la suma de las cuotas cierra exacta en el último mes. Se revisa una vista previa y se registra un asiento por mes (Debe gasto / Haber depreciación acumulada, agrupado por cuentas) con fecha del último día del mes. Los meses van en orden por activo, no se puede saltar un mes ni repetirlo, y se respeta el cierre de períodos contables. Solo se puede anular el último mes registrado, con asiento de reverso.
- **Baja o venta**: retira el costo, la depreciación y el deterioro acumulados, registra el cobro en la venta y la ganancia o pérdida. Avisa si faltan meses de depreciación antes de la fecha de baja. Si el activo fue revaluado, traslada el superávit a resultados acumulados (NIC 16 párr. 41). En la venta se puede vincular la factura emitida en AELA para informarla en el F104 como venta de activo fijo (402/412/422 o 404/406).
- **Reportes**: resumen por categoría, tabla de depreciación proyectada por activo y exportación del registro a Excel.
- Un activo con depreciaciones, ajustes o asiento de alta no permite cambiar costo, fechas, vida útil ni categoría; solo se elimina si no tiene movimientos contables.
- **Ajustes de valor** (fase PRO): mejora, revaluación (NIC 16), deterioro y su reversión (NIC 36), cada uno con su asiento. Se aplican al cierre del mes, con la depreciación al día, y desde el mes siguiente la cuota se recalcula sobre el nuevo valor en libros y la vida restante.
- **Centro de costo**: el gasto de depreciación del asiento mensual se separa por el centro de costo de cada activo.
- **Traslados**: el cambio de ubicación o custodio queda en un historial y genera el acta de entrega-recepción en PDF.
- **Reporte tributario**: depreciación deducible vs no deducible del año (límite por vida útil tributaria, revaluación y deterioro), en pantalla y Excel, como apoyo para el F101.
- **Importación Excel**: plantilla descargable para cargar activos existentes como saldo inicial; se valida y luego se confirma, todo o nada.
- En el F104, las compras clasificadas como "Activo Fijo" se informan en los casilleros 501/511/521 y las ventas de activos con factura vinculada en 402/412/422 y 404/406/414/416.
- **Ficha técnica** (fase 3): cada categoría define sus campos (texto, número, fecha o lista); el activo guarda sus especificaciones, condición física y garantía. Se editan aunque el activo tenga movimientos contables.
- **Fotos y documentos**: hasta 15 archivos por activo (3 MB c/u); la foto principal sale en la hoja de vida.
- **Mantenimiento**: órdenes preventivas, correctivas o de inspección (`MT-#####`), con asiento opcional del costo; plan preventivo por frecuencia en meses que se reprograma solo; alertas a 30 días de mantenimientos y garantías.
- **Toma física** (`TF-#####`): verificación con lector de QR o código; al cerrar, los pendientes quedan como no encontrados, los hallados en otra ubicación se trasladan y se actualiza la condición. Exportable a Excel.
- **PDF**: hoja de vida, etiquetas QR (A4, 24 por hoja; el QR abre el activo en `/activos-fijos?codigo=`) y acta de baja.

## Plan de cuentas base

El sistema instala automaticamente un plan de cuentas base al crear la primera empresa o una nueva empresa.

Ese plan:
- es editable
- se puede complementar
- se puede volver a sincronizar desde el modulo de contabilidad
- sirve como punto de partida para que el contador lo adapte a la realidad de la empresa

## Talento Humano (RRHH)

Disponible desde plan **Medium**. Se activa desde Configuracion del Sistema con el toggle `talentoHumanoHabilitado`.

### Maestros

**Departamentos**
- CRUD de departamentos por empresa
- contador de empleados asignados
- desactivacion protegida (no se puede desactivar si tiene empleados activos)

**Cargos**
- CRUD de cargos por empresa
- vinculacion opcional a un departamento

**Empleados**
- datos personales: cedula/pasaporte, nombres, apellidos, email, telefono, direccion, fecha de nacimiento, sexo, estado civil
- datos laborales: tipo de contrato, fecha de ingreso, salario base, departamento, cargo
- configuracion IESS: codigo de afiliacion, porcentaje de aporte (9.45% personal / 11.15% patronal)
- flags: `afiliadoIESS`, `tieneRenta`, `fondosReserva` (este ultimo habilita el calculo tras 1 año)
- estado activo/inactivo con fecha y motivo de salida

### Nomina / Rol de Pagos

- una nomina por mes/año por empresa
- estados: `BORRADOR` → `PROCESADA` → `PAGADA`
- al crear, calcula automaticamente todos los empleados activos con los siguientes conceptos:

**Ingresos:**
- salario base
- horas extras suplementarias (valor hora × 1.25)
- horas extras extraordinarias (valor hora × 1.50)
- otros ingresos (libre)

**Descuentos:**
- aporte personal IESS (9.45%)
- impuesto a la renta (ingreso manual)
- prestamos IESS (ingreso manual)
- anticipos (ingreso manual)
- otros descuentos (libre)

**Informativos (no descuentos del mes):**
- decimo tercer sueldo proporcional (salario/12)
- decimo cuarto sueldo proporcional (SBU/12, SBU = $460 para 2024)
- fondos de reserva proporcional (salario/12, solo si aplica)

**Aporte patronal IESS: 11.15%** (costo empresa, informativo)

Flujo:
1. Crear nomina → calculo automatico base
2. Editar detalles individuales (horas extras, bonos, descuentos especiales)
3. Procesar (estado PROCESADA)
4. Marcar como Pagada (estado PAGADA, bloqueada para edicion)

### Ausencias / Vacaciones

Tipos disponibles:
- Vacacion
- Permiso Personal
- Enfermedad
- Maternidad
- Paternidad
- Licencia

Flujo:
- registro con fechas inicio/fin (calculo automatico de dias)
- aprobacion por supervisor o admin
- historial por empleado

### Permisos

| Permiso | Roles |
|---------|-------|
| `rrhh.ver` | admin, supervisor, contador |
| `rrhh.gestionar` | admin, supervisor |
| `rrhh.nomina` | admin, contador |

### Rutas frontend

| Ruta | Componente | Permiso |
|------|------------|---------|
| `/talento-humano` | TalentoHumanoHub | rrhh.ver |
| `/talento-humano/empleados` | ListaEmpleados | rrhh.ver |
| `/talento-humano/empleados/:id` | FormEmpleado | rrhh.ver |
| `/talento-humano/empleados/nuevo` | FormEmpleado | rrhh.gestionar |
| `/talento-humano/departamentos` | Departamentos | rrhh.gestionar |
| `/talento-humano/cargos` | Cargos | rrhh.gestionar |
| `/talento-humano/nomina` | Nomina | rrhh.nomina |
| `/talento-humano/ausencias` | Ausencias | rrhh.ver |

### API backend

Todas las rutas bajo `/api/talento-humano`. Protegidas con `soloMediumOPro` y autenticacion JWT.

```
GET    /departamentos
POST   /departamentos
PUT    /departamentos/:id
DELETE /departamentos/:id

GET    /cargos
POST   /cargos
PUT    /cargos/:id

GET    /empleados
GET    /empleados/:id
POST   /empleados
PUT    /empleados/:id

GET    /nomina
GET    /nomina/:id
POST   /nomina
PUT    /nomina/:nominaId/detalle/:empleadoId
PATCH  /nomina/:id/estado
DELETE /nomina/:id

GET    /ausencias
POST   /ausencias
PATCH  /ausencias/:id/aprobar
DELETE /ausencias/:id

GET    /dashboard
```
