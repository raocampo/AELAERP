# Plan: Módulo "Equipos y Servicio Técnico"

> **Estado (2026-12-19): fases 0 a 5 implementadas (plan completo)**, activables por empresa
> como el módulo Restaurante. Ver `pendientes-2026-12-18-modulo-equipos-servicio-tecnico.md`
> y `pendientes-2026-12-18-fase1-imei-compras-ventas.md` (fase 1: IMEI en compras y
> ventas, garantía en la factura; quedan la NC parcial y el buzón).
> Fase 4 (trade-in y reacondicionamiento): `pendientes-2026-12-18-tradein-reacondicionamiento.md`.
> Fase 5 (reportes, consulta pública con QR, mantenimiento preventivo): `pendientes-2026-12-19-equipos-fase5-qr-reportes.md`.

## 1. Origen y objetivo

Un cliente pidió un módulo de "Dispositivo móvil" con:
- control del IMEI;
- garantías;
- equipos reacondicionados con sus características (modelo, capacidad,
  color…);
- trade-in, es decir, recibir equipos usados como parte de pago;
- trazabilidad de cada equipo.

El usuario pidió dos cosas más:
- **No hacerlo solo para celulares.** Debe servir para cualquier negocio de
  tecnología: celulares, computadoras, tablets, impresoras, electrodomésticos,
  etc. Cada cliente activa solo las opciones que necesita.
- **Incluir el taller:** registrar equipos que entran por mantenimiento o
  reparación.
- **No afectar lo que ya funciona.**

Nombre propuesto: **Equipos y Servicio Técnico**. Para el cliente actual se
configura como "Celulares", con IMEI.

## 2. Qué existe hoy y cómo se aprovecha

| Pieza existente | Dónde | Uso en el módulo |
|---|---|---|
| Interruptores de módulo por empresa | `configuracion_sistema.*Habilitado`, `MODULOS_TODOS` y `modulosContratados` en `utils/configuracionSistema.js`, `middleware/modulos.js` (`requiereModulo`) | Nuevo interruptor `equiposHabilitado`, igual que Restaurante |
| Stock por producto | `productos_servicios.stockActual` | **No cambia.** Las unidades con serie se registran aparte y deben coincidir con ese número |
| Movimientos de inventario | `utils/inventario.js` (`aplicarMovimientoInventario`, `aplicarMovimientosVentaDesdeDetalles`), usado en compras, facturas, notas de venta, inventario y productos | Se le agrega un paso opcional, dentro de la misma transacción, para las líneas con serie |
| Líneas de documentos en JSON | `facturas.detalles`, `facturas_compra.detalles`, `notas_venta.detalles`… | Cada línea puede llevar `series: [equipoId…]` **sin cambiar las tablas** |
| Liquidación de compra | módulo existente | Documento de respaldo ante el SRI cuando se compra un equipo usado a una persona sin RUC (trade-in) |
| Anticipos de clientes | `anticipos_cliente` | Abono del cliente al dejar un equipo en el taller |
| Clientes, facturas, POS, proformas, bajas de inventario, etiquetas con código de barras, cifrado (`utils/cifrado.js`), permisos (`autorizarPermiso`, `permisosExtra`), adjuntos (como en activos fijos), envío de correo | — | Se reutilizan sin cambios |

**Lo que no existe y hay que crear:**
- control por unidad (serie o IMEI);
- características variables por tipo de equipo;
- órdenes de servicio (taller);
- reclamos de garantía;
- trade-in;
- historial por unidad.

**Hallazgo técnico:** el XML de la factura que se envía al SRI (`utils/sri.js`)
hoy no genera `detallesAdicionales` por línea. Para que el IMEI salga en la
factura hay que agregarlo. Ese cambio solo se activa en líneas que llevan
serie: una factura sin series produce exactamente el mismo XML de hoy, y una
prueba lo verificará.

## 3. Principios de arquitectura (para no afectar lo existente)

1. **Solo se agrega, no se modifica.**
   - Todo va en tablas nuevas.
   - En tablas existentes solo se agregan columnas opcionales o con valor por
     defecto: `productos_servicios.controlSerie` (falso por defecto) y
     `equipoTipoId` (opcional).
   - No se renombra ni se borra nada.
2. **Doble interruptor.** El código nuevo solo se ejecuta si **la empresa**
   tiene `equiposHabilitado` **y el producto** tiene `controlSerie = true`. En
   cualquier otro caso se sigue exactamente el camino de hoy.
3. **Lógica aislada.**
   - Todo vive en `utils/equipos.js` y en rutas nuevas (`/api/equipos`,
     `/api/servicio-tecnico`).
   - Las rutas existentes solo agregan una llamada opcional del tipo
     `if (activo) await equipos.registrarSalida(tx, …)` dentro de su
     transacción actual. Si esa llamada falla, se revierte toda la operación:
     no quedan ventas sin serie ni series sin venta.
4. **El stock sigue siendo el de siempre.**
   - `stockActual` y el kárdex no cambian.
   - Regla: unidades en stock del producto = `stockActual`.
   - Un reporte de cuadre muestra las diferencias.
5. **Contabilidad sin cambios en la fase inicial.** El costo de venta sigue con
   el método actual del producto. El costo de cada unidad se guarda solo para
   reportes de margen. El costo exacto de cada unidad en la contabilidad queda
   como opción futura (ver §9).
6. **Pruebas de regresión.**
   - Las 338 pruebas actuales deben pasar sin tocarlas.
   - Se agregan pruebas que comprueban que una empresa **sin** el módulo emite
     facturas, compras y ventas del POS idénticas a las de hoy.
7. **Activación por cliente.** El súper admin lo habilita en el cliente piloto
   (`modulosContratados`). Ningún otro cliente lo ve.

## 4. Configuración por cliente ("tipos de equipo")

El módulo es genérico. Lo que cambia por rubro se define en **tipos de
equipo** que configura cada empresa, a partir de plantillas que ya vienen
cargadas:

| Plantilla | Identificadores | Características |
|---|---|---|
| Celulares / tablets | IMEI 1 (obligatorio, 15 dígitos con dígito verificador), IMEI 2, serie | Marca, modelo, capacidad, color, RAM, salud de batería %, grado (A/B/C) |
| Computadoras | Serie (obligatoria) | Marca, modelo, procesador, RAM, disco, pantalla |
| Impresoras / electrodomésticos | Serie | Marca, modelo, tipo |
| Genérico | Serie | Libre |

Cada tipo de equipo define:
- `identificadores`: clave, etiqueta, si es obligatorio, si es único y qué
  validación aplica (`imei` = 15 dígitos con dígito verificador, `alfanumérico`
  o `libre`);
- `atributos`: clave, etiqueta y tipo (texto, número o lista de opciones);
- los meses de garantía por defecto para equipos nuevos y para reacondicionados.

**Opciones activables por empresa** (dentro del módulo):
- [ ] Control por serie/IMEI en compras y ventas: es el núcleo y siempre va
  activo.
- [ ] Garantías y reclamos.
- [ ] Taller: órdenes de servicio, mantenimiento y reparación.
- [ ] Reacondicionamiento de equipos propios.
- [ ] Trade-in: recibir equipos usados como parte de pago.
- [ ] Página pública para que el cliente consulte el estado de su orden.

## 5. Modelo de datos (tablas nuevas)

```
equipos_tipos            (empresaId, nombre, identificadores Json, atributos Json,
                          garantiaMesesNuevo, garantiaMesesReacond, activo)

equipos                  ← una fila por unidad física
  empresaId, equipoTipoId, productoId?            (productoId null = equipo de un cliente)
  identificadorPrincipal  (IMEI 1 o serie)
  identificadores Json, atributos Json
  propietario             EMPRESA | CLIENTE
  clienteId?              (dueño, si es de cliente; comprador, si se vendió)
  condicion               NUEVO | REACONDICIONADO | USADO
  grado?                  A | B | C
  estado                  EN_STOCK | RESERVADO | VENDIDO | EN_TALLER |
                          EN_REACONDICIONAMIENTO | DEVUELTO_PROVEEDOR | BAJA | ENTREGADO
  sucursalId?             (ubicación; se reemplaza por bodega cuando exista multibodega)
  costo, costoReparaciones, precioSugerido
  origen                  COMPRA | TRADE_IN | INGRESO_MANUAL | INVENTARIO_INICIAL | TALLER
  origenDocTipo/origenDocId, ventaDocTipo/ventaDocId, fechaVenta, garantiaHasta

equipos_identificadores  (empresaId, equipoId, tipo, valor)  ÚNICO(empresaId, valor)
                          → impide repetir un IMEI, incluido el IMEI 2

equipos_eventos          ← historial (trazabilidad); solo se agregan filas, nunca se editan
  equipoId, fecha, tipo (INGRESO_COMPRA, VENTA, DEVOLUCION, ANULACION_VENTA,
  INGRESO_TALLER, DIAGNOSTICO, REPARACION, ENTREGA, TRADE_IN, REACONDICIONADO,
  RECLAMO_GARANTIA, BAJA, CAMBIO_ESTADO, AJUSTE), usuarioId, documentoTipo/Id,
  detalle Json, costo?

ordenes_servicio         ← taller
  empresaId, sucursalId, numero (secuencial por empresa), clienteId, equipoId
  tipo                    REPARACION | MANTENIMIENTO | GARANTIA | REACONDICIONAMIENTO
  fallaReportada, accesoriosRecibidos, estadoFisico, claveDesbloqueo (CIFRADA)
  diagnostico, presupuesto, aprobadoPor/fechaAprobacion
  tecnicoId, prioridad, fechaPromesa
  estado                  RECIBIDO → EN_DIAGNOSTICO → ESPERA_APROBACION → EN_REPARACION
                          → ESPERA_REPUESTO → LISTO → ENTREGADO
                          (también: NO_REPARADO, ANULADA, ABANDONADO)
  garantiaServicioDias, facturaId?, anticipoId?, codigoConsulta (página pública)

ordenes_servicio_items   (ordenId, tipo REPUESTO|MANO_OBRA, productoId?, equipoRepuestoId?,
                          cantidad, precio, costo, descontadoInventario Boolean)
ordenes_servicio_adjuntos (fotos del equipo al recibirlo y al entregarlo)

garantias_reclamos       (equipoId, clienteId, fecha, falla, estado,
                          resolucion REPARADO|REEMPLAZADO|NOTA_CREDITO|RECHAZADO,
                          ordenServicioId?, equipoReemplazoId?)

trade_in                 (empresaId, clienteId, equipoId, fecha, valorAcordado,
                          lista de revisión Json, declaración de procedencia (Sí/No + texto),
                          verificación de IMEI no bloqueado (manual: Sí/No + nota),
                          estado PENDIENTE|APLICADO|ANULADO,
                          liquidacionCompraId?, facturaAplicadaId?)
```

Columnas nuevas en tablas existentes (todas opcionales, con valor por defecto):
- `productos_servicios.controlSerie Boolean @default(false)`;
- `productos_servicios.equipoTipoId Int?`;
- `configuracion_sistema.equiposHabilitado Boolean @default(false)`;
- `configuracion_sistema.equiposOpciones Json?`.

Migraciones: Prisma más `applySchemaFixes.js`, con
`CREATE TABLE IF NOT EXISTS` y `ADD COLUMN IF NOT EXISTS`, como en las
migraciones anteriores.

## 6. Flujos e integración con lo existente

### 6.1 Compra de equipos

En la compra, si la línea es de un producto con serie, se piden tantos IMEI o
series como unidades.
- Se pueden escanear, pegar una lista o subir un Excel.
- Se crean unidades `EN_STOCK` con el costo unitario de la línea y se registra
  el evento `INGRESO_COMPRA`.
- Las compras que llegan del buzón del SRI quedan "pendientes de series" hasta
  que se registren (`items_compra_pendientes` ya existe).

### 6.2 Venta (factura, nota de venta, POS)

- En la línea se escanea o busca el IMEI, y solo se ofrecen unidades
  `EN_STOCK` de ese producto.
- La cantidad debe ser igual al número de series.
- Al guardar, en la misma transacción que hoy descuenta stock:
  - la unidad pasa a `VENDIDO`;
  - se guarda el `clienteId`;
  - se calcula `garantiaHasta` según su condición;
  - se registra el evento `VENTA`.
- **El IMEI se imprime en la factura**:
  - en el XML va en `detallesAdicionales` de la línea (máximo 3 por línea);
  - en el PDF va debajo de la descripción.
- Las proformas pueden **reservar** unidades de forma opcional.

### 6.3 Anulación, nota de crédito y baja

- **Venta anulada o nota de crédito por devolución:** la unidad vuelve a
  `EN_STOCK`, o a `EN_TALLER` si llega para revisión. Se registra el evento.
- **Baja de inventario:** la unidad pasa a `BAJA`.
- Se usa el mismo lugar donde hoy se revierte el inventario
  (`facturas.js`, alrededor de la línea 1622). Las notas de crédito se revisan
  en la fase 1 para confirmar dónde devuelven stock.

### 6.4 Taller (mantenimiento y reparación)

1. **Recepción:** cliente, equipo (se busca por IMEI o serie; si es nuevo, se
   crea con propietario `CLIENTE`), falla, accesorios, estado físico, fotos y
   clave de desbloqueo (guardada cifrada).
   - Se imprime el **comprobante de recepción** en PDF, con los términos y un
     espacio para la firma.
   - Opcional: abono como anticipo del cliente.
2. **Diagnóstico y presupuesto** → el cliente aprueba o rechaza. La aprobación
   se registra con quién la dio y cuándo; el mensaje por WhatsApp o correo se
   prepara para que el usuario lo envíe.
3. **Reparación:** se agregan repuestos y mano de obra.
   - Los repuestos se descuentan del inventario con el mecanismo de hoy (salida
     tipo `SERVICIO_TECNICO`).
   - La mano de obra es un producto de tipo servicio.
4. **Listo** → aviso al cliente. **Entregado** → se genera la factura desde la
   orden, igual que hoy se pasa de proforma a factura.
   - Se aplica el anticipo.
   - Queda la garantía del servicio en días.
5. El historial queda en el equipo. Si vuelve a entrar, se ven sus reparaciones
   anteriores.
6. **Mantenimiento preventivo (opcional, fase posterior):** próxima fecha de
   mantenimiento por equipo y lista de equipos con mantenimiento vencido.
7. **Equipos abandonados:** reporte de órdenes en `LISTO` con más de N días
   sin retirar.

Los equipos de clientes **nunca** tocan el stock: tienen propietario `CLIENTE`
y no tienen producto.

### 6.5 Garantías

- Se busca por IMEI y se ve: dónde se compró, cuándo, si la garantía está
  vigente y su historial.
- Se registra el reclamo, que abre una orden de servicio de tipo `GARANTIA`
  sin cobro de mano de obra.
- **Resoluciones posibles:**
  - reparado;
  - reemplazado: sale otra unidad y la anterior regresa;
  - nota de crédito, con el módulo de hoy;
  - rechazado.

### 6.6 Trade-in (equipo usado como parte de pago)

1. **Revisión del equipo:**
   - lista de revisión: pantalla, batería, cámaras, Face ID o huella, cuenta
     iCloud/Google liberada;
   - fotos;
   - verificación de que el IMEI **no esté reportado como robado o bloqueado**.
     La consulta es manual y queda registrada; en Ecuador está la lista de
     ARCOTEL, y la consulta automática dependería de que exista un servicio
     disponible;
   - **declaración de procedencia lícita** firmada por quien entrega el equipo.
2. **Valor acordado.** El equipo ingresa como `USADO`, `EN_STOCK` (o
   `EN_REACONDICIONAMIENTO`), con origen `TRADE_IN` y costo igual al valor
   acordado.
3. **Respaldo tributario:** si el vendedor es una persona sin RUC, se emite una
   liquidación de compra con el módulo existente.
4. **Se aplica en la venta del equipo nuevo** como forma de pago, compensando
   el valor del equipo recibido.
5. **Acta de trade-in** en PDF.

> ⚠️ **A validar con el contador antes de implementar:**
> - el tratamiento del IVA en la compra de bienes usados a personas naturales;
> - qué forma de pago del SRI se usa para la compensación (probablemente
>   "Compensación de deudas");
> - el asiento contable (inventario de usados contra la cuenta por pagar al
>   cliente, compensada con la cuenta por cobrar).

### 6.7 Reacondicionamiento (equipos propios)

1. Una orden de servicio interna de tipo `REACONDICIONAMIENTO` sobre una unidad
   propia la pasa a `EN_REACONDICIONAMIENTO`, y ya no se puede vender.
2. Los repuestos consumidos salen del inventario y su costo se suma al costo de
   la unidad (`costoReparaciones`).
3. Al terminar, la unidad pasa a `REACONDICIONADO`, con su grado A, B o C,
   vuelve a `EN_STOCK` y queda con un precio sugerido.

### 6.8 Trazabilidad

Cada unidad tiene una ficha con todo su historial: compra o trade-in →
reacondicionamiento → venta → reclamos → reparaciones.

Un **buscador global** por IMEI o serie, que funciona con lector de código de
barras, muestra en qué estado está la unidad, dónde está y a quién pertenece.

### 6.9 Reportes

- Unidades en stock por producto, condición y grado.
- Antigüedad del stock.
- Cuadre entre `stockActual` y las unidades registradas.
- Margen por unidad (precio menos costo, incluidas reparaciones).
- Garantías vigentes y por vencer.
- Órdenes por estado y por técnico, tiempo promedio de reparación y equipos
  abandonados.
- Trade-ins del período.

Todos se exportan a Excel y PDF, como los reportes actuales.

## 7. Pantallas (frontend)

Hay un menú nuevo, **Equipos y Servicio Técnico**, que solo se ve con el módulo
activo. Tiene estas pantallas:
- **Equipos:** buscador por IMEI o serie, listado y ficha con su historial.
- **Órdenes de servicio:** tablero por estados (columnas que se arrastran),
  recepción, detalle e impresión.
- **Garantías.**
- **Trade-in.**
- **Configuración:** tipos de equipo, plantillas y opciones del módulo.

Cambios pequeños en pantallas existentes, que **solo aparecen con el módulo
activo y en productos con serie**:
- **Producto:** casilla "Controlar por serie/IMEI" y selección del tipo de
  equipo.
- **Compra:** botón "Registrar series" en la línea.
- **Factura, nota de venta y POS:** campo para escanear el IMEI en la línea.
- **Etiquetas:** imprimir el código de barras con el IMEI.

Permisos nuevos, sobre el esquema actual de roles y `permisosExtra`:
- `equipos.ver`
- `equipos.gestionar`
- `servicio.recepcion`
- `servicio.tecnico`
- `servicio.entregar`
- `tradein.aprobar`

## 8. Fases propuestas

Cada fase se publica por separado, con pruebas, y se activa primero solo en el
cliente piloto.

| Fase | Contenido | Tamaño |
|---|---|---|
| **0. Base** | Interruptor del módulo; tipos de equipo y plantillas; `controlSerie` en productos; tablas `equipos`, `equipos_identificadores` y `equipos_eventos`; ficha y buscador; **carga inicial por Excel** de las unidades que el cliente ya tiene, cuadrada contra `stockActual` | Mediano |
| **1. Compras y ventas con serie** | Series en compras (incluidas las pendientes del buzón), factura, nota de venta, POS, anulación, nota de crédito, bajas; IMEI en el XML y el PDF; fecha de garantía automática | Grande: toca los flujos centrales, aunque protegido por los interruptores |
| **2. Taller** | Órdenes de servicio de principio a fin; comprobante de recepción; presupuesto y aprobación; repuestos y mano de obra; facturar la orden; anticipo; avisos | Grande |
| **3. Garantías** | Consulta por IMEI, reclamos y sus resoluciones; se apoya en el taller | Pequeño |
| **4. Trade-in y reacondicionamiento** | Revisión, declaración, liquidación de compra, compensación en la venta, actas; reacondicionamiento con costo acumulado | Mediano, más la validación tributaria |
| **5. Reportes y extras** | Reportes del §6.9, página pública del estado de la orden, mantenimiento preventivo | Mediano |

Orden recomendado: 0 → 1 → 2 → 3 → 4 → 5. Las fases 0 y 1 ya cubren lo que más
pide el cliente: IMEI y trazabilidad de compra y venta.

## 9. Riesgos y cómo se controlan

| Riesgo | Control |
|---|---|
| Romper la facturación de otros clientes | Doble interruptor (empresa y producto), pruebas de regresión con XML idéntico sin series, activación solo en el piloto |
| Que el stock y las unidades no coincidan | Todo en la misma transacción, reporte de cuadre, carga inicial obligatoria antes de activar el control |
| IMEI duplicados o mal digitados | Índice único y validación del dígito verificador del IMEI |
| Equipos robados recibidos en trade-in | Verificación registrada, declaración de procedencia, fotos e identificación del vendedor |
| Datos sensibles (claves de desbloqueo) | Guardadas cifradas con `utils/cifrado.js`, visibles solo con permiso y borradas al entregar el equipo |
| Costo real por unidad en la contabilidad | Fase inicial: costo de hoy para la contabilidad y costo por unidad solo en reportes. Si el contador lo pide, el costeo exacto por unidad se diseña aparte |
| Límite de 3 detalles adicionales por línea en el XML del SRI | Con 1 o 2 IMEI por unidad, se agrupan los IMEI en un detalle (máx. 300 caracteres); si no caben, se dividen en varias líneas |

## 10. Decisiones pendientes del usuario o del cliente

1. Nombre definitivo del módulo y si tendrá un precio aparte o irá en un plan.
2. ¿El cliente tiene varios locales o bodegas? Si sí, conviene hacer antes la
   **multibodega**, que es otro proyecto (ver §11), o empezar usando la
   sucursal como ubicación.
3. Garantías por defecto: meses para equipos nuevos, reacondicionados y
   reparaciones.
4. Trade-in: el tratamiento tributario y contable que confirme el contador
   (§6.6).
5. ¿Hay que guardar la clave de desbloqueo, o el cliente prefiere no pedirla?
6. Textos legales del comprobante de recepción del taller, por ejemplo: plazo
   para retirar el equipo y responsabilidad por la información guardada en él.

## 11. Fuera de este plan

Son los otros faltantes que se detectaron en la lista del cliente. Cada uno
lleva su propio plan:
- multibodegas;
- conciliación bancaria automática con extracto;
- conciliación de tarjetas de crédito;
- cheques posfechados recibidos;
- ATS semestral;
- consulta al Registro Civil.
