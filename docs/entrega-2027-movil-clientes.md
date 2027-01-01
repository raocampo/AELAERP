# Clientes y tablas en celular

La tarjeta de clientes activos usa un agregado de todos los clientes de la
empresa, independiente de la página visible o del texto de búsqueda. El mismo
resumen incluye total y clientes con contacto. `GET /api/clientes` conserva su
listado y total filtrado, y agrega `resumen: {total, activos, conContacto}`.
No se modifica ninguna ficha ni se comparte información entre empresas.

Clientes y el carrito del POS usan tarjetas a 600 px o menos; escritorio
conserva las tablas. Los controles de selección, edición y cantidad mantienen
sus acciones. El detalle de factura ya disponía de tarjetas en el main actual;
se verificó con textos largos y se conserva.

Validación: PostgreSQL desechable con 61 clientes, 58 activos, páginas de 50 y
búsqueda de una sola fila; resumen constante por empresa. Chrome local a
375/1280 px con datos ficticios: sin desplazamiento horizontal en clientes,
carrito y detalle, y edición de cantidad en POS. No se emitieron documentos.
