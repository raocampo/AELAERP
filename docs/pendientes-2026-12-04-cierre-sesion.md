# Cierre de sesión — 2026-12-04

Resumen de lo realizado el 3 y 4 de diciembre de 2026 y lista de trabajo
para retomar. Cada entrega se subió a `main` y quedó verificada en
producción:

- GitHub CI (`quality`) en verde.
- Railway `/api/health` respondiendo `healthy`.
- Vercel publicado en `aela.corpsimtelec.com`.
- Las rutas nuevas responden 401 sin sesión, es decir, existen y están
  protegidas.

## Realizado

### 4 de diciembre

| Commit | Qué se hizo | Detalle |
|---|---|---|
| `e434cdf` | **Activos Fijos, fase 3 (operativa)**: ficha técnica por categoría, fotos y documentos, mantenimiento con plan preventivo y alertas, toma física con lector de QR, etiquetas QR, hoja de vida y acta de baja en PDF. Ideas tomadas del proyecto SVEHCSA. | `pendientes-2026-12-04-activos-fijos-fase3.md` |
| `57c36a2` | **Superávit por revaluación** trasladado a resultados acumulados al dar de baja un activo (NIC 16 p.41). **Ventas de activos fijos en el F104** (402/412/422 y 404/406) con la factura de AELA vinculada. | `pendientes-2026-12-04-activos-venta-superavit.md` |
| `f7017a1` | **Lint del frontend: de 20 advertencias a 0**, sin cambiar el comportamiento. | mismo documento |
| `8ff5f62` | **Bajas de inventario** con respaldo tributario (Circular NAC-DGECCGC26-00000006): registro `BI-#####`, descuento de stock, asiento, declaración juramentada, acta PDF, documentos, reporte anual y anulación. Además, arreglos del menú lateral y de los accesos rápidos. | `pendientes-2026-12-04-bajas-inventario.md` |
| `8d4380c` | Permiso propio **`inventario.bajas`**: las bajas también las registran el contador y el asistente de contabilidad, sin darles los ajustes manuales de stock. | mismo documento |

### 3 de diciembre (resumen)

| Commit | Qué se hizo | Detalle |
|---|---|---|
| `44775f7` | Módulo de Activos Fijos: depreciación mensual y baja o venta. | `pendientes-2026-12-03-activos-fijos.md` |
| `be0956c` | Novedades del SRI: gran contribuyente (Anexo 24), materiales de construcción y pago a cuenta de utilidades no distribuidas. | `pendientes-2026-12-03-sri-novedades.md` |
| `eeae173` | Activos Fijos PRO: ajustes de valor, traslados con acta, reporte tributario e importación desde Excel. | `pendientes-2026-12-03-activos-fijos-pro.md` |
| `bbf2985` | SBU 2026 (USD 482), liquidaciones de compra en el ATS y registro del envío de facturas por correo. | `pendientes-2026-12-03-afinamiento.md` |

### Calidad al cierre

- Pruebas del backend: 291/291. Frontend: 31/31. Lint sin advertencias.
  Build correcto.
- Migraciones nuevas, todas idempotentes y todas incluidas en
  `applySchemaFixes.js` (aplicadas a todos los tenants):
  - `20261204000000_activos_fijos_ficha_mantenimiento_tomas`
  - `20261205000000_activos_fijos_venta_superavit`
  - `20261206000000_bajas_inventario`
- Pruebas de integración contra PostgreSQL temporal, todas en verde:
  - activos fase 1, PRO y fase 3;
  - venta con superávit (22/22);
  - bajas de inventario (35/35).

### Pendientes cerrados, según confirmó el usuario

- **LSAC**: los asientos de notas de crédito de junio 2026 están resueltos.
- **El Rincón de la Catedral**: el reenvío de las facturas 508, 510 y 480
  está resuelto.
- **Impresora térmica del punto de venta**: los recibos funcionan.

## Para retomar mañana

### Pruebas en producción (las hace el usuario; no requieren código)

1. **Bajas de inventario**:
   - Registrar una baja real con el usuario de la contadora.
   - Elegir o crear la cuenta de gasto "Pérdida por baja de inventario"
     la primera vez.
   - Revisar el acta en PDF y el asiento.
2. **Activos Fijos**:
   - En Categorías, pulsar una vez "Crear categorías predeterminadas" para
     cargar los campos de ficha técnica en las categorías existentes.
   - Imprimir etiquetas QR y probar la lectura con el celular.
3. **Etiquetas de productos** en la impresora térmica: falta probarlas.
4. **Venta sin internet** (modo offline del POS): probar en un navegador
   real.
   - En el navegador: DevTools → Network → Offline.
   - Vender desde el POS.
   - Volver a conectar y confirmar que la venta se sincroniza sola.

### Desarrollo (en orden sugerido)

1. **Actualizar `docs/estado-proyecto.md`**. Tiene secciones antiguas que
   ya están resueltas: "subir a producción", "SBU hardcodeado en $460",
   etc. Conviene dejarlo como foto fiel del sistema actual.
2. **SBU 2027**: cargarlo en `backend/utils/sbuEcuador.js` en cuanto el
   Ministerio de Trabajo publique el acuerdo (normalmente a fines de
   diciembre).
3. **Sucursales, fases 2 a 4**: caja diaria por caja, stock por sucursal y
   reportes por sucursal. Están documentadas desde julio y no se han
   implementado.
4. **Modo sin conexión en Compras y Caja Diaria**: hoy solo existe en el
   POS.
5. **Seguridad**: verificación en dos pasos para administradores y una
   política de contraseñas configurable.
6. **Activos Fijos, mejoras opcionales**:
   - leer el QR con la cámara dentro del sistema;
   - indicadores de costo de mantenimiento;
   - impuesto diferido de revaluación y deterioro (NIC 12).
7. **Pruebas automáticas de pantallas completas** (tipo Playwright) para
   los flujos críticos: venta, compra y cierre de caja.

### Por confirmar con el contador

- La tabla de tramos del art. 39.2.1 para el pago a cuenta de utilidades no
  distribuidas, antes de la primera declaración. La pantalla ya lo
  advierte.
- Que cada empresa tenga una cuenta de gasto adecuada para las bajas de
  inventario y la de resultados acumulados (3.1.03.002 / 30601) para el
  superávit de activos.

### Dependen de terceros

- **AVALAB**: reenvío de las facturas que faltan, notas de crédito y
  cobros. Depende de ellos (`pendientes-2026-11-10-avalab-conciliacion-cobros-bancos.md`).

## Notas para la próxima sesión

- Flujo de trabajo:
  1. Probar: `npm test` en el backend; lint, vitest y build en el frontend.
  2. Hacer commit y push a `main`, que despliega a producción.
  3. Verificar CI, Railway y Vercel.
- Toda migración nueva debe ser idempotente y agregarse también a
  `backend/scripts/applySchemaFixes.js`.
- No ejecutar `prisma format`: reformatea todo el esquema.
- `ensureCuentaMovimiento` (utils/contabilidad.js) **renombra** una cuenta
  existente con el mismo código. En módulos nuevos, solo sugerir cuentas
  existentes y dejar que el usuario las elija.
