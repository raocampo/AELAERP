# Bajas de inventario con respaldo tributario — 2026-12-04

Cierra el pendiente de la **Circular NAC-DGECCGC26-00000006** (R.O. 3er
Supl. 372, 18-sep-2026), anotado en `pendientes-2026-12-03-sri-novedades.md`.
También deja al día el estado de pendientes que el usuario confirmó.

## Norma aplicada

La circular y el art. 28 num. 8 del Reglamento a la LRTI establecen:

- La pérdida por baja de inventarios es deducible si se justifica con una
  **declaración juramentada ante notario o juez**. La otorgan el
  **representante legal, el bodeguero y el contador**.
- En la declaración debe constar la **destrucción** o la **donación** a
  una entidad pública o a una institución privada sin fines de lucro con
  estatutos aprobados. En la donación comparece también su representante.
- La circular deja sin efecto el criterio de la NAC-DGECCGC14-00004: **ya
  no hay plazo hasta el 31 de diciembre** para otorgar la declaración.
- El SRI puede pedir en cualquier momento las actas, los documentos y los
  registros contables.

Fuentes: resúmenes de Bustamante Fabara, GSI, IFS Group y ERB sobre la
circular.

## Implementado

Pantalla nueva **Inventario → Bajas de inventario** (`/inventario/bajas`).
También tiene acceso rápido desde Inventario.

1. **Registro de la baja** (numeración `BI-#####`)
   - Datos de la baja: fecha y motivo.
   - Causa: caducidad, daño, deterioro, obsolescencia, robo (delito), caso
     fortuito u otra.
   - Destino: destrucción o donación.
   - Productos: se buscan por código o nombre entre los que tienen stock.
   - Al registrar:
     - Descuenta el stock con un movimiento `BAJA` en el kardex. No permite
       dar de baja más de lo que hay.
     - Valora la baja al costo unitario registrado del producto.
     - Con contabilidad habilitada, genera el asiento Debe gasto (pérdida
       por baja) / Haber inventario. En el plan Lite se registra sin
       asiento.
   - Cuentas: la de inventario es la configurada para el costo de ventas
     (o 1.1.04.001). Para el gasto se sugiere la última usada, una cuenta
     cuyo nombre hable de bajas o pérdidas de inventario, o 520228 en el
     plan Supercias. **Nunca crea ni renombra cuentas**: si no hay una
     adecuada, el contador la crea y la elige.
2. **Justificación tributaria**
   - Se registran los comparecientes (representante legal, bodeguero,
     contador) y la declaración (fecha, notaría o juzgado y número). En
     una donación también la entidad beneficiaria (razón social, RUC
     validado de 13 dígitos y representante).
   - Se puede completar después y sin plazo. La baja queda **Justificada**
     o **Pendiente**, con la lista de lo que falta. Mientras esté
     pendiente, se reporta como no deducible.
3. **Acta de baja en PDF**, una para destrucción y otra para donación:
   - empresa, motivo, productos con cantidades y costos, y total;
   - asiento contable, entidad beneficiaria y datos de la declaración;
   - nota legal y espacios de firma (en la donación, también el de la
     entidad beneficiaria).
4. **Documentos de respaldo**: declaración escaneada, acta firmada, fotos de
   la destrucción, acta de recepción de la donación o denuncia. Son PDF o
   imágenes de hasta 5 MB, con un máximo de 20 por baja.
5. **Reporte anual**
   - En pantalla: total al costo, justificadas (deducibles) y pendientes,
     con filtro por año y por justificación.
   - En Excel: una hoja de resumen por baja y otra con el detalle de
     productos.
6. **Anulación**: con motivo obligatorio. Devuelve el stock (movimiento
   `BAJA_ANULADA`) y genera un asiento de reverso. Una baja anulada no se
   puede editar ni anular otra vez.
7. **Permisos**
   - Consultar: `inventario.ver`.
   - Registrar, justificar y anular: permiso propio `inventario.bajas`
     ("Registrar bajas de inventario"). Lo tienen admin, supervisor,
     **contador**, **asistente de contabilidad**, facturador y secretaria.
     Se agregó a pedido del usuario: las bajas también las hace
     contabilidad.
   - No se usa `inventario.gestionar`, para no dar a contabilidad los
     ajustes manuales de stock ni el borrado de inventario.
   - El vendedor no puede registrar bajas. A otro usuario se le puede dar
     el permiso individual desde la gestión de usuarios.
   - Requiere el módulo de inventario habilitado.

### Arreglos de paso en el menú

- La barra de accesos rápidos de Inventario repetía la clave `/productos`
  (aviso de React en la consola). Ahora la clave es la ruta más la
  etiqueta.
- El menú lateral marcaba dos opciones a la vez cuando una ruta contiene a
  otra (Inventario con Bajas, Productos con Etiquetas, Compras con sus
  subpáginas). Ahora solo se marca la más específica.

## Base de datos

- Migración `20261206000000_bajas_inventario` (idempotente), incluida en
  `applySchemaFixes.js`.
- Tablas nuevas: `bajas_inventario`, `bajas_inventario_items` y
  `bajas_inventario_adjuntos`.

## API

Todas bajo `/api/inventario/bajas`:

- `GET /opciones`: causas, destinos, tipos de documento y cuentas
  sugeridas.
- `GET /productos?q=`: productos con stock.
- `GET /?anio=&estado=&justificacion=PENDIENTE|JUSTIFICADA`: listado con su
  resumen.
- `GET /reporte?anio=`: Excel.
- `POST /`: registra la baja.
- `GET /:id`: detalle.
- `GET /:id/acta`: PDF.
- `PUT /:id/justificacion`: datos de la declaración y del beneficiario.
- `POST /:id/anular` `{ motivo, fecha? }`.
- `POST /:id/adjuntos` (multipart `archivo`, `tipo`).
- `GET|DELETE /adjuntos/:aid`.

## Verificación

- Pruebas del backend: 291/291, incluidas 5 nuevas
  (`test/bajasInventario.test.js`). Frontend: 31/31, lint sin advertencias
  y build correcto.
- PostgreSQL 17 temporal:
  - migración aplicada;
  - fixes aplicados dos veces sin advertencias (291 sentencias);
  - `migrate diff` sin diferencias en las tablas nuevas.
- Integración HTTP: 35/35 verificaciones.
  - Registro: validaciones, stock y kardex, asiento cuadrado.
  - Justificación: completa después del 31 de diciembre; en donación exige
    la entidad beneficiaria.
  - Documentos y PDF.
  - Resumen y Excel.
  - Anulación con reverso y devolución del stock.
  - Plan Lite sin asiento.
  - Un vendedor recibe 403; contador y asistente de contabilidad pueden
    registrar.
- Actas en PDF revisadas como imagen (destrucción y donación, 1 página cada
  una).
- Pantallas revisadas con capturas en Edge (escritorio y celular), sin
  errores de consola.

## Estado de pendientes confirmado por el usuario (2026-12-04)

- **LSAC** (asientos de notas de crédito de junio 2026): resuelto.
- **El Rincón de la Catedral** (reenvío por correo de las facturas 508,
  510 y 480): resuelto.
- **Impresora térmica del punto de venta**: los recibos ya funcionan.
  - Falta probar las **etiquetas** de productos en la impresora.
- **Venta sin internet (modo offline del POS)**: falta probarla en un
  navegador real.

## Pendiente

- Probar en producción la impresión de etiquetas y la venta sin internet.
- SBU 2027 cuando se publique el acuerdo del Ministerio de Trabajo.
- Confirmar con el contador la tabla del art. 39.2.1 (pago a cuenta de
  utilidades no distribuidas).
- Impuesto diferido de activos fijos (NIC 12).
- Sucursales, fases 2 a 4: caja diaria por caja, stock y reportes por
  sucursal.
- Modo sin conexión en Compras y Caja Diaria.
- Verificación en dos pasos para administradores.
- Actualizar `estado-proyecto.md`: tiene secciones antiguas ya resueltas.
