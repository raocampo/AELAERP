# Afinamiento general y pendientes — 2026-12-03

Revisión de los pendientes documentados contra el código actual. La lista de
`estado-proyecto.md` (sección "Pendiente") es de mayo y está superada en
buena parte; los pendientes vigentes están en los `pendientes-*.md` fechados.

## 1. SBU 2026 (nómina)

- **Problema:** AELA usaba USD 480 "SBU 2025" por defecto, un valor que no
  corresponde a ningún año (2024: 460; 2025: 470; **2026: 482**, Acuerdo
  MDT-2025-195, R.O. Supl. 187 de 18-dic-2025). Afectaba el décimo cuarto y
  la proyección del impuesto a la renta de los empleados.
- **Solución:**
  - Nuevo `utils/sbuEcuador.js` con el SBU oficial por año. La nómina usa el
    SBU del año del período (generación, edición de detalle y vista previa
    del IR).
  - El valor de Configuración del Sistema solo aplica a años que aún no
    están en la tabla (p. ej. el SBU 2027 antes de actualizar AELA).
  - Migración `20261203030000_sbu_2026`: valor por defecto 482 y corrección
    de las empresas que tenían 460, 470 o 480.
  - Al llegar el acuerdo del SBU 2027 (diciembre), agregar el año a
    `SBU_POR_ANIO`.

## 2. ATS: liquidaciones de compra en compras

- **Problema:** se reportaban en `<ventas>` con tipo 03, que no es un código
  de ventas. Además el talón PDF las sumaba en VENTAS.
- **Solución:**
  - Ahora van en `<detalleCompras>` con tipoComprobante 03, el proveedor como
    sujeto (cédula o pasaporte) y las retenciones emitidas con documento
    sustento 03 (`detalleAir`, retención de IVA por casillero, datos de la
    retención).
  - Formas de pago si superan USD 500.
  - El cálculo de retenciones se comparte con las facturas de compra
    (`retencionesCompraAts`).
  - El talón PDF y la pantalla del ATS las muestran en COMPRAS.
- **Hallazgo adicional:** la `razonSocial` del informante en la cabecera del
  ATS se enviaba tal cual. El XSD solo admite letras, dígitos y espacios, así
  que una empresa "S.A." o "CÍA. LTDA." generaba un ATS inválido. Ahora se
  limpia igual que `denoCli`.
- **Validación:** ATS generado contra PostgreSQL con una liquidación y su
  retención, **válido contra `ats.xsd` oficial del SRI** (lxml).

## 3. Correo de facturas: registro y reenvío

- **Problema:** pendiente desde octubre. No quedaba registro de si el RIDE
  llegó al comprador ni había forma de reenviarlo.
- **Solución:**
  - `enviarDocumentoFiscal` devuelve el resultado (enviado, error o sin
    destinatario; proveedor e ID del mensaje).
  - Cada factura guarda estado, destinatario, fecha, ID del proveedor,
    último error y número de intentos (`utils/correoFacturas.js`). Funciona
    en el flujo normal y en la cola SRI.
  - Nuevo `POST /api/facturas/:id/reenviar-correo` (al comprador o a otro
    correo), que regenera el RIDE.
  - El detalle de la factura muestra el estado del envío y el botón
    "Enviar por correo".
  - Migración `20261203040000_correo_facturas`.
- **Correos omitidos de El Rincón de la Catedral** (facturas 508, 510 y
  480, octubre): ya se pueden reenviar desde el detalle de cada factura con
  "Enviar por correo". No se enviaron automáticamente porque son envíos a
  clientes reales.

## Validación

- Backend 277/277. Nuevas pruebas:
  - SBU por año.
  - Retenciones de compras y limpieza de la razón social del ATS.
  - Estado del correo registrado en la cola SRI: enviado, error y sin
    destinatario.
- PostgreSQL 17 temporal: migraciones y `applySchemaFixes` dos veces; el
  SBU queda en 482 y el valor por defecto en 482; las 6 columnas de correo
  quedan sin diferencias contra `schema.prisma`.
- Frontend: lint sin errores, 31/31, build.

## Pendientes que siguen abiertos

- 20 advertencias de lint en el frontend: código sin uso en Buzón SRI,
  Compras y Productos, y dependencias de `useEffect`. No afectan al usuario;
  limpiarlas con cuidado, porque cambiar dependencias puede alterar el
  comportamiento.
- Activos fijos: traslado del superávit por revaluación a resultados
  acumulados al dar de baja (hoy es manual) e impuesto diferido.
- Circular NAC-DGECCGC26-00000006 (bajas de inventario deducibles): evaluar
  un registro de bajas con su documentación.
- AVALAB: reenvío de las 60 facturas faltantes, cobros y notas de crédito
  (depende de AVALAB).
- Ventas de activos fijos en el F104 (402/412/422): requiere marcar en la
  factura de venta que el bien es un activo fijo.
