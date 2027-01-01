# Ficha del proveedor y bancarización

La ficha se completa al editar un proveedor, con permiso de compras y operación
avanzada. Guarda régimen informado, condición de agente por confirmar/sí/no,
concepto habitual y plazo de crédito. No incorpora tasas supuestas ni aplica
retenciones automáticamente. El aviso local de identificación permite guardar
un proveedor cuya identificación haya sido confirmada por otra fuente.

API: `GET/PUT /api/perfil-proveedor/:id`, siempre por empresa y con validación
de los campos admitidos. El botón de la ficha guarda esos datos por separado
de los datos generales del proveedor.

En Configuración → General, los planes con operación avanzada pueden guardar
el umbral de bancarización de su empresa. Nace NULL, vacío y sin advertencias:
el dueño indicó que aún no hay valor confirmado por su contador. Vaciarlo lo
deja nuevamente sin configurar. No cambia deducibilidad ni bloquea documentos.

API: `GET/PUT /api/bancarizacion` requiere configuración. La consulta
`POST /api/bancarizacion/consulta` es de lectura y admite compras o facturación;
devuelve advertencia solo si hay umbral configurado y el monto lo alcanza.
No se fijó ningún umbral legal ni global.

Base: migración idempotente de perfil JSON y umbral opcional, incluida también
en applySchemaFixes. Sin cambios en claves ni cupos. No se ha migrado producción.

## Piezas de compra para sesión principal

`utils/destinoCompra.js` y `DestinoLineaCompra.jsx` preparan inventario, gasto o
activo fijo, con confirmación explícita y marca de no deducible. No están
conectados a la ruta de compras reservada. La sesión principal debe conservar
estos campos en detalles, usar la ficha como sugerencia y confirmar antes de
afectar inventario, gasto/activo y asiento. Los documentos antiguos siguen su
flujo actual; no se reinterpretan sus destinos ni deducibilidad.
