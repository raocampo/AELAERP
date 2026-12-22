# 22-dic-2026 — Facturar desde sucursales u otro establecimiento

## 1. Pregunta del usuario
«¿Cómo funciona facturar con sucursales o con otro establecimiento? ¿Falta algo por habilitar?»
Después de la revisión, el usuario aprobó: «Sí, corrige la dirección del establecimiento y el numEstabRuc».

## 2. Cómo funciona hoy
- **Estructura:** Sucursales (establecimiento 001, 002… con dirección) → puntos de emisión (001, 002…, cada uno con su secuencial) → cajas.
- **Elegir desde dónde se emite:**
  - En el POS, la factura y la guía de remisión, el `SelectorPuntoVenta` toma el establecimiento y el punto de la caja abierta.
  - La clave de acceso y el número (002-001-000000007) usan ese establecimiento y ese punto.
- **Notas de crédito:** heredan el establecimiento y el punto de la factura que afectan (correcto).
- **ATS:** el bloque `ventasEstablecimiento` ya separa las ventas por código de establecimiento.
- **Requisito del SRI:** antes de emitir desde un establecimiento nuevo, ese establecimiento debe estar abierto en el RUC.

## 3. Lo que se corrigió (2026-12-22)
1. **estab y ptoEmi dentro del XML (error encontrado durante la revisión).**
   - El problema: la clave de acceso y el número usaban el punto elegido, pero `<estab>` y `<ptoEmi>` del XML salían con los valores de `configuracion_sri`. Un documento 002-001 llevaba `<estab>001</estab>`, y eso no cuadra con la clave de acceso.
   - Ahora los 6 tipos de comprobante (factura, nota de crédito, nota de débito, retención, liquidación de compra y guía de remisión, en 9 puntos del código) generan el XML con `configEmision(config, { empresaId, establecimiento, puntoEmision })`.
2. **Dirección del establecimiento.**
   - `<dirEstablecimiento>` del XML sale de `sucursales.direccion` del establecimiento que emite.
   - «Dir. Sucursal» del RIDE de la factura y de la liquidación también sale de ahí.
   - Casos especiales:
     - si la sucursal no tiene dirección y es el establecimiento de la configuración, se usa la dirección de la configuración;
     - si es otro establecimiento, se omite la dirección y no se imprime la de la matriz por error;
     - si la consulta falla, la emisión no se detiene.
3. **ATS `numEstabRuc`.**
   - La ficha técnica del ATS lo define como el «Número de Establecimientos del sujeto pasivo inscritos en el RUC». Es un conteo de 3 dígitos, no un código.
   - Antes enviaba el código del establecimiento de la configuración, casi siempre «001».
   - Ahora envía el mayor de estos valores:
     - las sucursales activas;
     - los establecimientos distintos con ventas en el período;
     - 1.
   - Ejemplo: con 001 y 002 activos, envía «002».

### Archivos
- Nuevo: `backend/utils/establecimientoEmision.js` (`configEmision`, `direccionDeEstablecimiento`, `numeroEstablecimientos`).
- `backend/routes/facturas.js`, `notasDebito.js`, `retenciones.js`, `liquidacionesCompra.js`, `guiasRemision.js` (XML).
- `backend/utils/sri.js` (RIDE de factura y liquidación).
- `backend/routes/ats.js` (`numEstabRuc`).
- Pruebas: `backend/test/establecimientoEmision.test.js` (4). La suite del backend da 473/473.

## 4. Lo que sigue pendiente (no se tocó)
- **Selector de caja en notas de débito, retenciones y liquidaciones:** hoy emiten con el establecimiento de la configuración o con el que llegue en el pedido. Habilitarlo solo si un cliente emite esos documentos desde varias sucursales.
- **Notas de venta (RIMPE):** usan un solo secuencial por empresa; es una limitación conocida.
- **Puntos no registrados:** `siguienteSecuencialFacturaAtomico` crea el punto de emisión si no existe. Conviene registrar siempre los puntos en Sucursales con su secuencial inicial.
- **Datos de la sucursal:** registrar en cada sucursal la dirección exacta que figura en el RUC.
- **Prueba del usuario:** emitir en el ambiente de pruebas desde una caja del establecimiento 002 y revisar que el XML y el RIDE muestren 002 y la dirección de esa sucursal.
