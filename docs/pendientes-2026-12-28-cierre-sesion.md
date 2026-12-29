# Cierre de sesión — 28-dic-2026

`main` queda en `395d709`, publicado. CI correcta, despliegue de Vercel y Railway correcto y `/api/health` en 200.

## 1. Publicado hoy

| Commit | Cambio |
|---|---|
| `904cf7a` | La consulta por RUC o cédula ya no crea proveedores ni clientes antes de pulsar «Guardar». Era la causa de «ya existe como cliente». |
| `8361a3d` | Corrige la CI: las pruebas web cargan utilidades de la app sin depender de Expo. |
| `82e906b` | Columna de IVA en el libro de ventas, forma de pago CRÉDITO con condiciones en el documento y control de cheques en Bancos ([detalle](pendientes-2026-12-28-iva-credito-cheques.md)). |
| `395d709` | «Guardar sin firmar» ya no firma ni envía al SRI. |

Además, el usuario confirmó que la compra con nota de venta ya se registra en producción.

Comprobaciones del último cambio: 535 pruebas del backend, 15 de integración, 104 de la web, lint y compilación. Ninguna pantalla de hoy se probó en un navegador desde esta máquina.

## 2. Para mañana, en este orden

1. **Probar en producción** (recargar con Ctrl+F5):
   - crear un proveedor que ya es cliente, y que el cliente que lo reportó lo confirme;
   - libro de ventas en PDF: columna de IVA;
   - factura a crédito: condiciones en el RIDE y cuenta por cobrar;
   - cheques: emitir, posfechar, marcar pagado y anular;
   - «Guardar sin firmar» y luego «Firmar y enviar» desde el detalle.
2. **Revisar facturas anteriores** que se quisieron guardar como borrador: el botón las enviaba al SRI. Si alguna está autorizada y no correspondía, hay que anularla.
3. **Confirmar con el contador** que el crédito se informa con el código SRI 20 y plazo.
4. **Revisar la rama de auditoría** (sección 3).

Los demás pendientes siguen en [estado-proyecto.md](estado-proyecto.md), sección 5.

## 3. Rama de auditoría (no publicar sin autorización)

La auditoría está en la rama local `fix/revision-2026-12-28` de la máquina Windows. No está en GitHub y **no va a producción** hasta que terminen sus tareas y el usuario lo autorice.

Para revisarla desde esta máquina, en la de Windows:

1. Traer `origin/main` a la rama. Posibles conflictos en `facturas.js`, `cxc.js`, `sri.js` y `FormFactura.jsx`.
2. En «Guardar sin firmar» hay dos versiones del mismo cambio (notas de la rama en `docs/pendientes-2026-12-28-guardar-factura-sin-firmar.md`, sin publicar): dejar una sola. La de la rama menciona más pruebas que la publicada.
3. `git push -u origin fix/revision-2026-12-28`. Publicar la rama no despliega en producción por sí solo; conviene confirmar que Vercel no la use como producción.

## 4. Cuidado con esta carpeta

- MEGA trajo a medias los archivos de la auditoría. `git status` muestra decenas de archivos modificados y sin seguimiento que **no son de `main`**: no usar `git add -A`, `git commit -a`, `git restore` ni `git stash`.
- Aquí fallan 3 pruebas del backend y la compilación web por esa mezcla y porque `node_modules` trae binarios de Windows. No reinstalar en esta carpeta: afectaría a la otra máquina.
- Para publicar desde aquí: copia limpia con `git archive HEAD` fuera de MEGA, aplicar y probar ahí, y armar el commit con un índice temporal (`GIT_INDEX_FILE`) que incluya solo esos archivos.

## 5. Límites conocidos

- Una factura guardada sin firmar ya ocupa número, descuenta inventario y entra en caja. El SRI puede rechazar una fecha de emisión atrasada.
- La venta a crédito no está en el POS, la app ni las notas de venta.
- Cuentas por cobrar lista también ventas de contado sin cobro registrado (comportamiento anterior).
- Los totales del PDF de ventas incluyen facturas anuladas (comportamiento anterior).
- Los cheques anulados antes del cambio no devolvieron el saldo.
