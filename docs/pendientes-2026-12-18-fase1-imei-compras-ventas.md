# 2026-12-18 — Fase 1 del módulo Equipos: IMEI en compras y ventas, garantía en la factura

Pedido: "Implementa la fase 1: IMEI en compras y facturas, revisando el manual del
SRI […] cuando hay venta de celulares y equipos tecnológicos […] garantía […]
para que en la factura vaya lo de la garantía."

Todo depende del interruptor del módulo Equipos (`equiposHabilitado`), por empresa.
Con el módulo apagado, o en ventas sin equipos, el comprobante sale **idéntico**
al de antes (comparado byte a byte contra la versión en producción).

## 1. Qué dice la norma (fuentes oficiales revisadas)

| Fuente | Qué exige | Cómo lo cumple AELA |
|---|---|---|
| Reglamento de Comprobantes de Venta, Retención y Complementarios (reforma del 29-12-2023), **Art. 19 num. 2** (facturas) y **Art. 21 num. 1** (notas de venta) | "Tratándose de bienes que están identificados mediante códigos, número de serie o número de motor, deberá consignarse obligatoriamente dicha información." | IMEI o serie de cada unidad en el comprobante |
| Ficha Técnica de comprobantes electrónicos (esquema offline, v2.32): `<detalle>` → `<detallesAdicionales>` | Hasta **3** `<detAdicional nombre="" valor=""/>` por ítem, de hasta **300** caracteres; van entre `<precioTotalSinImpuesto>` e `<impuestos>`. El ejemplo oficial usa Marca/Modelo/Chasis | `IMEI` (o `Serie`), `Garantia` y `Condicion` por ítem |
| Ficha Técnica, `<infoAdicional>` | Hasta 15 `<campoAdicional>` de 300 caracteres | Campo `Garantia` con el texto de la garantía; se respeta el máximo contando Gran Contribuyente y RUC Proveedor |
| Ley Orgánica de Defensa del Consumidor, **Art. 11** | Los bienes durables (eléctricos, electrónicos…) deben tener garantía, indicando qué cubre, condiciones, plazo, quién la otorga y dónde se hace efectiva | Plazo por unidad ("12 meses, hasta 18/12/2027") + texto configurable con empresa y dirección |
| LODC **Art. 12** | Los productos usados, reconstruidos o con deficiencias deben indicarse "de manera visible, clara y precisa, en los anuncios, facturas o comprobantes" | `Condicion: Reacondicionado grado A` / `Usado` en el ítem |

Sin norma del SRI que pida un formato especial para celulares: el IMEI es el
"número de serie" del Art. 19. Si una línea tiene tantas unidades que sus IMEI
pasan de 300 caracteres (unas 18 con un IMEI cada una), AELA pide dividirla en
varias líneas antes de reservar el número de factura.

## 2. Qué se hizo

### Base de datos (migración `20261219000000_productos_control_serie`, idempotente, también en `applySchemaFixes`)
- `productos_servicios.controlSerie` (se vende con IMEI/serie) y `equipoTipoId`.
- `equipos.compraId` y `equipos.compraLinea` (de qué compra y línea vino cada unidad).
- `notas_venta.infoAdicional` (JSON, para el texto de garantía; igual que `facturas.infoAdicional`).

### Backend
- **`utils/equiposVenta.js`** (nuevo):
  - `prepararSeriesVenta`: antes de reservar el secuencial valida cada IMEI. La unidad debe existir, ser de la empresa, estar en stock, ser del mismo producto y no estar repetida. También valida que la cantidad sea igual al número de IMEI. Arma los `detallesAdicionales` y el campo `Garantia`. Descarta los `equiposVendidos` que mande el cliente (los calcula solo el servidor).
  - `aplicarVentaSeries`: dentro de la transacción de la venta marca cada unidad VENDIDA con cliente, fecha y garantía, y registra el evento VENTA con el documento. El UPDATE es condicional (solo si sigue en stock), así dos cajas no pueden vender el mismo IMEI.
  - `revertirVentaSeries`: al anular, las unidades vuelven a stock (evento ANULACION_VENTA).
  - `registrarSeriesCompra`: crea las unidades de una línea de compra (origen COMPRA). El costo de cada unidad es el subtotal de la línea entre sus unidades; no se pueden registrar más unidades que las de la línea.
  - `darDeBajaUnidadesCompra`: al anular o eliminar la compra, las unidades pasan a BAJA y sus IMEI quedan libres. Se bloquea si alguna ya se vendió.
- **`utils/sri.js`**:
  - `<detallesAdicionales>` en la factura, solo si hay datos.
  - `data.camposAdicionales` en `<infoAdicional>`.
  - En el RIDE, los datos del equipo van debajo de la descripción y la garantía en Información Adicional (sale de `facturas.infoAdicional`).
- **`routes/facturas.js`**: emisión (validar → XML → marcar vendidos) y anulación (devolver a stock).
- **`routes/notasVenta.js`**:
  - En crear, editar y anular, igual que en facturas. Al editar se devuelven las unidades anteriores y se venden las nuevas en la misma transacción.
  - El PDF A4 y el recibo de 80 mm muestran el IMEI y la garantía.
- **`utils/impresoraEscPos.js`**: el ticket térmico imprime los datos del equipo.
- **`routes/compras.js`**: la anulación y la eliminación aplican `darDeBajaUnidadesCompra`.
- **`routes/equipos.js`**:
  - `GET /disponibles` (unidades en stock para vender);
  - `GET /productos-serie` (códigos con control de serie);
  - `GET /compra/:id`;
  - `POST /ingreso-compra`.
- **`routes/productos.js`**: guarda `controlSerie` y `equipoTipoId`.
- **`utils/equiposOpciones.js`**: nueva opción `textoGarantiaFactura`. Admite `{empresa}` y `{direccion}` y tiene un máximo de 300 caracteres; si se deja vacía, vuelve al texto por defecto.

### Frontend
- `Equipos/SelectorSeries.jsx`: ventana para escanear, digitar o marcar los IMEI de la línea. Si un IMEI no se puede vender, dice por qué (vendido, de cliente, de otro producto o no registrado).
- POS, Factura y Nota de venta:
  - al agregar un producto con control de serie se abre el selector;
  - la cantidad de la línea es un botón "N · IMEI";
  - no deja emitir si faltan IMEI.
- POS: **escanear el IMEI** en el campo de código agrega el producto con ese IMEI ya elegido.
- Compras → detalle: botón "IMEI x/N" en las líneas de productos con control de serie (`Equipos/RegistrarSeriesCompra.jsx`). Se ingresa un renglón por equipo; si tiene IMEI 1 e IMEI 2, ambos van en el mismo renglón separados por "/".
- Gestión de Productos: casilla "Se vende con IMEI / número de serie" y el tipo de equipo (solo con el módulo activo).
- Configuración del sistema → Equipos: texto de garantía de la factura.
- Ayuda: nueva sección 3 "IMEI en compras y ventas, con garantía en la factura".

### Pruebas
- `test/equiposVenta.test.js`: 15 pruebas.
  - XML: la etiqueta va en su lugar y con máximo 3 datos; el campo Garantia va antes del RUC Proveedor.
  - Sin módulo o sin equipos no cambia nada.
  - Errores de validación.
  - Venta, doble venta bloqueada y anulación.
  - Compra: costo por unidad, tope por cantidad, IMEI repetido, anulación bloqueada y liberación de IMEI.
  - Tope de 300 caracteres.
- Resultados:
  - backend 373/373;
  - frontend (vitest) 43/43;
  - `vite build` correcto;
  - XML sin equipos idéntico byte a byte al de producción (script de comparación en el scratchpad);
  - RIDE de ejemplo revisado como imagen.

## 3. Cómo se usa (resumen para el cliente)
1. Configuración del sistema → activar Equipos; revisar el texto de garantía.
2. Equipos → Tipos de equipo: crear "Celulares" (12 meses nuevo / 3 reacondicionado).
3. Gestión de Productos: marcar "Se vende con IMEI" en cada modelo y elegir el tipo.
4. Registrar la compra como siempre; en su detalle, botón "IMEI 0/N" → escanear los IMEI.
5. Vender en el POS, la factura o la nota de venta escaneando el IMEI.

## 4. Sin "rubro principal": el tipo lo define cada producto

Pedido del usuario (con captura de Configuración del sistema): no se debe escoger un
rubro, porque hay clientes que venden toda la tecnología y los electrodomésticos a la
vez; cada producto, según su categoría, activa lo que le corresponde.

- Se quitó el selector "Rubro principal" de Configuración del sistema; la opción
  `rubro` ya no existe en `equiposOpciones` (si estaba guardada, se ignora).
- Al usar el módulo por primera vez (`GET /api/equipos/tipos`) se crean solos los
  cuatro **tipos base**:
  - Celulares y tablets: IMEI 1, IMEI 2 y serie; 12 meses de garantía nuevo y 3 meses reacondicionado.
  - Computadoras y laptops: serie.
  - Impresoras y electrodomésticos: serie.
  - Otros equipos: serie.

  Solo se crean si la empresa no tiene ninguno (`asegurarTiposBase`; índice único y
  `skipDuplicates`). Se pueden ajustar o ampliar en Equipos → Tipos de equipo.
- **Cada producto indica su tipo** en Gestión de Productos:
  - el tipo es obligatorio al marcar "Se vende con IMEI";
  - la pantalla muestra qué identificadores pide y la garantía;
  - de ahí salen el IMEI o la serie al registrar la compra y los meses de garantía al vender.
- Al registrar un equipo y elegir el producto, el tipo se toma del producto. Ya no
  hay un tipo preseleccionado por rubro: la lista dice "— Elija el tipo —".
- Prueba nueva (tipos base una sola vez); backend 374/374.

## 5. Pendiente (no incluido en esta fase)
- ~~**Devolución con nota de crédito parcial**~~ — hecho el mismo día: ver `pendientes-2026-12-18-taller-ordenes-servicio.md` §6.
- ~~Registrar IMEI desde las **compras pendientes del buzón**~~ — hecho: ver `pendientes-2026-12-18-imei-buzon-bajas-unidad.md` §1.
- ~~**Bajas de inventario** de productos con serie: elegir qué unidades salen~~ — hecho: ver `pendientes-2026-12-18-imei-buzon-bajas-unidad.md` §2.
- **Cuadre**: si se vende un producto con serie sin el módulo, o se registra stock sin IMEI, el cuadre de Equipos mostrará la diferencia.
  - Para el stock que ya existía sin IMEI: botón 📱 en Productos (ver `pendientes-2026-12-18-taller-ordenes-servicio.md` §1).
- ~~Fases 4 (trade-in, requiere al contador) y 5 siguen sin autorizar.~~ Implementadas el 2026-12-18 y el 2026-12-19; los supuestos del trade-in siguen por validar con el contador (ver `pendientes-2026-12-19-cierre-sesion.md`).
