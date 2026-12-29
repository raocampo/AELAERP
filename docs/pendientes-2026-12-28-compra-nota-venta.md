# 28-dic-2026 — Puesta al día y nota de venta recibida en Compras

## Estado para retomar

**Cerrado (28-dic):** el usuario confirmó que la nota de venta ya se registra en
Compras. Lo que sigue en esta sección y en «Siguiente paso del incidente» queda
como antecedente.

Prioridad acordada: revisar este incidente antes de seguir con funciones nuevas.
La captura muestra `Invalid prisma.facturas_compra.create() invocation` y un
texto demasiado largo para su columna, sin identificarla (`not available`).
El botón dice «Registrar compra por 50.00»: es una **compra con nota de venta
del proveedor**, no la emisión de una nota de venta a un cliente.

El usuario confirmó que no recuerda el número del comprobante, la autorización
ni los demás datos ingresados. Por ello, **no está demostrada la columna
causante**. La validación faltante está implementada; el usuario autorizó
commit y push a `main` para repetir las pruebas. La resolución del caso real
depende de su comprobación después del despliegue.

## Git y preservación del trabajo

- `git pull --ff-only` completado: `ca020d1` → `8926db2`, 125 commits.
- El primer intento descargó las referencias, pero abortó porque había muchos
  cambios locales. Se compararon todos los archivos modificados/no rastreados
  con `origin/main`: el código y la documentación ya coincidían con esa rama.
- Respaldo completo previo: stash `df485d941ea1166edfebda3e520b31ec81341177`,
  mensaje `respaldo-pre-pull-2026-12-28`. Se mantiene guardado.
- Tras el pull se recuperaron la diferencia propia de `landing/index.html`
  y las cachés `.gradle/` locales de los dos módulos Android. No forman parte
  de la corrección del incidente. La portada conserva un espacio final previo.
- No aplicar ese stash completo sobre la versión actual: contiene archivos
  que ahora ya están versionados. Usarlo para recuperar archivos concretos.

## Hallazgo y cambios

`POST /api/compras` enviaba los textos a Prisma sin validar los tamaños y
devolvía `error.message` al navegador. El formulario tampoco indicaba el
límite del número del comprobante. Esto permite reproducir la clase de error
de la captura con cualquier campo limitado que exceda su longitud.

- `backend/utils/validacionCompra.js`: validación de los 13 textos recibidos
  que tienen límite en `facturas_compra`, antes de abrir la transacción;
  respuesta `400` con `campo` y `mensaje`. Se cuentan caracteres Unicode.
- Se conserva íntegro el dato: no se recortan números, autorizaciones ni
  nombres. Número del comprobante: 17; autorización/clave: 49; identificación:
  20; razón social/nombre comercial/dirección: 300 caracteres.
- Se conserva la normalización existente, incluyendo los números cortos que
  ya se admitían. No se añaden ceros al secuencial de una nota antigua, para
  mantener su identificación y la detección de duplicados. Un secuencial de
  10 dígitos en el formato completo se rechaza con explicación.
- Respuesta legible ante `P2000` persistente (por ejemplo, un tenant con
  columna más estrecha). No se expone el mensaje interno de Prisma al cliente.
- Formulario: «Número de nota de venta» cuando corresponde y ayuda del formato.
- No se cambió el esquema ni se ejecutaron migraciones o escrituras en
  producción: no hay evidencia para ampliar una columna concreta.

## Validación

- Pruebas focalizadas: **24/24** (validación, precisión/conciliación XML y filtros).
- Las 16 pruebas nuevas comprueban cada límite contra `schema.prisma`, que un
  dato largo no inicia una transacción, el alta simulada de la nota de USD 50,
  la conservación de su numeración, los duplicados y los mensajes de `P2000`.
- Suite completa: **513/513 backend**, **99/99 frontend**; lint y compilación
  del frontend correctos. Logs locales ignorados por Git en `backups/verificacion-2026-12-28-*.log`.
- Las pruebas de backend simulan Prisma. No se ejecutaron pruebas de
  integración con PostgreSQL ni la operación original en producción.

## Siguiente paso del incidente

1. Confirmar el despliegue del cambio y probar el registro de una nota física de USD 50 con
   su número y autorización reales. Confirmar que aparece una sola vez en
   Compras y que se conservan el número y el total.
2. Si un dato es demasiado largo, corregir **solo ese campo** según el aviso;
   no recortar autorizaciones o secuenciales para forzar el registro.
3. Si datos válidos siguen generando el aviso genérico, revisar los logs del
   request y consultar los tamaños en la **BD del tenant afectado**, no solo
   en la maestra. Consulta de solo lectura:

   ```sql
   SELECT column_name, data_type, character_maximum_length
   FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'facturas_compra'
     AND character_maximum_length IS NOT NULL
   ORDER BY ordinal_position;
   ```

4. Comparar con `backend/prisma/schema.prisma`. Si hay divergencia, preparar
   una corrección idempotente y añadirla a `applySchemaFixes.js`, con respaldo
   antes de aplicarla. No dar el incidente por cerrado sin la prueba real.

## Después del incidente

- Nómina: verificar en fuente oficial la tabla de IR 2027; canasta familiar
  2027 cuando se publique. Las referencias normativas anteriores no se
  revalidaron en esta sesión.
- Pruebas con el usuario: app 1.2.6 (precio editable y POS para contador),
  caja/sucursal 002 y menú QR, Equipos/Taller, impresión y venta sin conexión.
- Compras: conciliación histórica del 10-dic y Buzón SRI en Railway.
- Mantener las decisiones vigentes: precio al vender libre; AELA Tienda,
  precios de firma, trato en landing y remitente institucional por decidir.
- Lista completa: [estado-proyecto.md](estado-proyecto.md), sección 5.

## Proveedor que «no se puede crear» (reporte de un cliente)

El cliente indicó que no podía crear un proveedor porque ya estaba creado como
cliente. Las tablas son independientes (`clientes` y `proveedores`, cada una
única por empresa e identificación): ser cliente no lo impide.

Causa encontrada en el código: `GET /api/proveedores/sri/:id` guardaba el
registro al salir del campo de identificación; «Guardar» intentaba crearlo de
nuevo y respondía 409. Clientes tenía el mismo fallo.

- Las dos pantallas consultan con `?guardar=0`, que no crea nada.
- Si el registro ya existe, se abre para editarlo.
- La consulta ya no borra dirección, correo ni teléfono precargados cuando no
  trae esos datos.
- Ventas, compras, POS y app no cambian: su consulta sigue guardando.
- Prueba: `backend/test/consultaSriSinGuardar.test.js`. Backend 529/529,
  frontend 104/104, lint de las dos pantallas y compilación correctos.
- Publicado en `904cf7a`; falta que el cliente repita el caso. Los registros que creó la consulta ya
  están en el maestro: se pueden buscar y completar.
