# Kardex valorizado

Disponible desde el panel de inventario en planes con operación avanzada,
permiso de consulta y módulo de inventario. Busque el producto, seleccione un
período y descargue Excel o PDF. Conserva consultas y descargas en cuentas
vencidas. Lite no incorpora esta nueva vista.

`GET /api/kardex/:id?desde=AAAA-MM-DD&hasta=AAAA-MM-DD` devuelve producto,
apertura, filas, cierre y advertencias. `formato=xlsx` o `pdf` descarga el
reporte completo del producto; no se limita a los movimientos visibles en la
pantalla anterior. Fechas de movimientos en hora de Ecuador.

Se utiliza el costo registrado en cada movimiento. No se reemplaza por el
costo actual del producto ni se asigna un costo supuesto a una apertura sin
soporte. Si hay diferencias entre movimientos o costos desconocidos, el saldo
monetario queda sin valorar y se explica el motivo. El saldo de unidades se
identifica como saldo según movimientos; el stock actual se conserva.

El reporte no establece un método contable distinto del registro existente,
no corrige movimientos ni modifica stock. El contador debe revisar aperturas
y cualquier diferencia señalada. Excel incluye hoja de contexto y advertencias;
PDF usa Noto Sans y repite cabecera al cambiar de página.

Pruebas unitarias de entradas, salidas, apertura, costos desconocidos y hora
de Ecuador. PostgreSQL: saldo de 9 unidades/USD18 con tres movimientos,
lectura real del XLSX, generación de PDF y aislamiento entre empresas.
