# Equipos: enlace de la orden, orden en A5, anticipo, técnicos, patrón y margen — 2026-12-20

Continúa la puesta al día del mismo día (`pendientes-2026-12-20-puesta-al-dia.md`).
Todo quedó en `main`. Pruebas al cierre: backend 424/424; frontend 68/68; eslint sin errores; build correcto.

## Confirmado por el usuario

- **ATS de Laboratorio San José: resuelto.** No ha vuelto a presentar errores en DIMM. Se retira de pendientes.

## Realizado

| Commit | Qué | Verificación |
|---|---|---|
| `1ff8fdc` | **El enlace o QR de la orden daba «Orden no encontrada»** (captura del usuario). `consultaOrden.js` filtraba `equipos_eventos.createdAt`, pero ese campo se llama `fecha`: Prisma rechazaba la consulta y toda orden real respondía 500. El mismo error rompía el reporte **Margen por unidad**. | Reproducido con una orden temporal en `scfi_dev` (500 → 200). Los 7 reportes de Equipos corren sin error contra PostgreSQL real. |
| `1ff8fdc` | Nueva prueba `test/camposPrisma.test.js`: falla si una consulta usa `createdAt` en un modelo que no lo tiene. | Detecta los dos errores con el código anterior. Las pruebas con Prisma simulado no los veían. |
| `1ff8fdc` | **Orden impresa: las dos copias en una sola hoja A5** (`A5_DOBLE`, A5 vertical, letra compacta). El formato **se elige al imprimir** y el computador recuerda el último; Configuración queda como predeterminado. | Puppeteer: 1 página, 8 términos largos y unos 2 cm libres para firmas. |
| `bc98d3c` | Corrección de `1ff8fdc`: el diálogo de formato usaba la misma clave que el aviso «Orden registrada»; al crear una orden se abrían los dos. El aviso ahora también permite elegir el formato. | Lint y build. |
| `55e8ca6` | **Anticipo del cliente al recibir el equipo** (detalle abajo). | Prueba de punta a punta por HTTP contra `scfi_dev` (22 comprobaciones) y asientos cuadrados. |
| `1b23b65` | **Reporte «Rendimiento por técnico»**: órdenes, terminadas, entregadas, en curso, no reparadas, horas promedio hasta «listo», % a tiempo, reingresos por garantía y mano de obra. Excel y PDF. | Prueba unitaria y ejecución contra PostgreSQL real. |
| `db262cf` | **Patrón de desbloqueo dibujado** en la recepción (cuadrícula 3×3, con el dedo o el mouse; incluye el punto intermedio como Android). Se guarda cifrado como `PATRON:1-5-9-6`; el técnico lo ve dibujado. | Arrastre simulado en Chrome: 1→3→9 = `1-2-3-6-9`. |
| `21dee05` | **Margen por unidad neto del descuento**: el evento VENTA guardaba el precio de lista. Ahora guarda el neto sin IVA (descuento de la línea, que incluye la parte del descuento general) y deja el precio de lista en el detalle. | Prueba unitaria. Las ventas anteriores conservan su valor. |

### Anticipo del cliente (detalle)

- **Dónde**: campo «Anticipo que deja el cliente» en la recepción, y la tarjeta «Anticipo del cliente» en la orden (registrar o devolver).
- **Al recibirlo**: número `ANT-CLI-…` con asiento Caja (o Bancos) / 2.1.05.001 Anticipos de Clientes. El efectivo entra a la caja del día y el anticipo se ve en la orden impresa.
- **Al cobrar la orden en el POS**: se aplica solo como forma de pago **SRI 15 (compensación)**.
  - Asiento: Anticipos / CxC.
  - No vuelve a tocar caja ni bancos (`uid` `ANT`).
  - También aparece en «saldo a favor» del POS y de la factura manual, igual que el trade-in.
- **Si se anula la factura**: el saldo vuelve al anticipo (`cobros_cliente.anticipoId`).
- **Devolver al cliente**: asiento reverso y egreso de caja. Hay tres bloqueos:
  - no se devuelve un anticipo con una parte ya aplicada;
  - no se anula una orden con anticipo sin usar;
  - el módulo Anticipos tampoco anula uno parcialmente aplicado (antes revertía el monto completo).
- **Migración** idempotente `20261224000000_anticipos_orden_servicio` (también en `applySchemaFixes.js`).

## Para retomar

### Pruebas en producción (las hace el usuario)

1. Abrir otra vez el enlace o QR de una orden real: ya no debe decir «Orden no encontrada». Si una orden vieja aún falla, revisar el log de Railway.
2. Imprimir una orden con «A5: las dos copias en una sola hoja A5» en la impresora real, eligiendo el papel A5 y «Márgenes: ninguno».
3. **Anticipo**: recibir un equipo con $X de anticipo en efectivo, cobrar la orden en el POS y revisar:
   - la línea «Anticipo ANT-CLI-…» en las formas de pago;
   - el RIDE con 15 – Compensación de deudas;
   - el cuadre de caja.
4. Dibujar un patrón en un celular o tablet (recepción desde el navegador del teléfono).
5. Reporte «Rendimiento por técnico» con datos reales.

### A validar con el contador

- Anticipo aplicado como **forma de pago 15 (compensación)**, igual que el trade-in. La alternativa es la forma de pago original del anticipo (01, 19 o 20); hay que confirmar cuál prefiere el SRI o el contador.
- El anticipo por transferencia o tarjeta usa la cuenta genérica 1.1.02.001 Bancos y no crea movimiento en el Libro de Bancos. Es el mismo comportamiento del módulo Anticipos de siempre.

### Limitaciones conocidas

- Las ventas de equipos anteriores al 20-dic conservan el precio de lista en el reporte de margen.

## Parte 2 (mismo día, tras las pruebas del usuario)

El usuario probó la orden y pidió tres cosas: un presupuesto real (antes solo se enviaba un mensaje con el total), registrar el costo desde la recepción (muchas veces el cliente ya lo sabe), y buscar repuestos en el sistema para que bodega sepa qué entregar o qué pedir, con aviso. Sobre la búsqueda: funcionaba, pero no decía nada cuando no había coincidencias. En su prueba no existía un producto «memoria».

| Commit | Qué | Verificación |
|---|---|---|
| `b506639` | **Notificaciones dentro del sistema**: campana en la barra superior, tabla `notificaciones` (una fila por destinatario, `clave` para no repetir), `/api/notificaciones`. Migración `20261225000000_notificaciones`. | Prueba de punta a punta. |
| `66bc317` | **Presupuesto real**: WhatsApp detallado (ítems, IVA, total, anticipo, por confirmar); documento imprimible/PDF con validez de 15 días y firma de aceptación; la página pública muestra el detalle en «espera de aprobación» o ya aprobado. **Repuestos**: estado por línea (en bodega / sin stock / no registrado). Al guardar, los que hay que pedir quedan SOLICITADOS y **bodega recibe el aviso** de qué entregar y qué pedir; bodega marca «pedido» y «llegó»; al llegar se avisa al técnico y a recepción. Página **Repuestos pendientes**. **Precio por confirmar** por repuesto. **Recepción con servicio y repuestos cotizados** y «el cliente aceptó este valor». Aviso al técnico al asignarle una orden. | Prueba de punta a punta (20 comprobaciones) y PDF revisado. |
| `0f1b39c` | **Anticipos aplicables en la factura en todas las empresas** Medium/Pro (antes solo con Equipos): `GET /anticipos/clientes/saldo` y el mismo selector «saldo a favor» del POS y de la factura. | Prueba de punta a punta con el módulo Equipos apagado. |
| `914a932` | **Pruebas de integración contra PostgreSQL en el CI** (job `integracion`, `postgres:16`): base vacía, migraciones y `applySchemaFixes`, servidor real y flujos por HTTP. En local: `DATABASE_URL=…/aela_ci_local npm run test:integracion` (solo borra bases con ci/test/integracion en el nombre). | Detecta el error del enlace de la orden si se reintroduce; el CI en GitHub pasó (`quality` e `integracion`). |
| `53e39cb` | **Monitoreo de errores 500**: cada error queda registrado (ruta, mensaje, stack, tenant, empresa, usuario); `GET /api/super-admin/errores`; correo a soporte (`SMTP_SOPORTE`) una vez por hora por error, máximo 20/hora, solo en producción (`ALERTAS_ERRORES=off` lo apaga). | Pruebas unitarias. |

Pruebas al cierre: backend 429/429; integración 4/4; frontend 69/69; eslint y build correctos.

### Pruebas en producción (parte 2)

1. Crear un producto de repuesto con stock y otro sin stock. Registrar una orden con ambos y con uno «por confirmar». Revisar la campana del usuario de bodega y la página **Repuestos pendientes**: entregar, marcar pedido y marcar que llegó.
2. **Presupuesto**: «📄 Presupuesto para el cliente» → imprimir/PDF y enviar por WhatsApp; abrir el enlace del cliente con la orden en «espera de aprobación».
3. **Recepción con costo**: marcar «el cliente aceptó este valor» y comprobar que la orden queda con el presupuesto aprobado.
4. En una empresa sin módulo Equipos, registrar un anticipo en Cuentas por Cobrar → Anticipos y aplicarlo en el POS.
5. Confirmar que `SMTP_SOPORTE` en Railway apunta al correo donde deben llegar los avisos de error.

### Ideas siguientes

- Avisos también por correo o WhatsApp a bodega, además de la campana.

## Parte 3 (mismo día, segunda ronda de pruebas del usuario)

El usuario mostró que el presupuesto llegaba sin cantidades ni precios, y que en el enlace el cliente solo veía «Comuníquese con nosotros», sin botón para aprobar.

**Causa:** las órdenes pasaban a «espera aprobación» sin servicio ni repuestos cargados. La orden 1 mostraba «Cobrar ($0.00)» y solo un valor estimado de $17. El presupuesto detallado se arma con esos ítems. Producción ya tenía la versión nueva (verificado en el JS publicado de Vercel).

| Commit | Qué | Verificación |
|---|---|---|
| `4cafdf6` | No se puede pasar a «espera aprobación» sin ítems con precio o un valor; al hacerlo se abre el presupuesto para enviarlo. **El cliente aprueba o rechaza desde el enlace** (confirmación, motivo opcional; `POST /api/consulta-orden/:codigo/respuesta`, límite por IP), con aviso al técnico y a recepción. El WhatsApp lleva «apruébelo o recházelo aquí». Lógica común `taller.responderPresupuesto`. | Integración 5/5 y captura a ancho de celular. |
| `adf4d1b` | Superadmin: sección **Errores del servidor**. | Lint y build. |
| `36af647` | **Anticipo por transferencia, tarjeta o cheque con su cuenta bancaria**: cuenta contable del banco, movimiento en el Libro de Bancos y devolución con movimiento contrario. **CxC → Anticipos ahora liga el cliente** (antes solo se escribía el nombre y el anticipo nunca salía como saldo a favor). Selector de banco también en el taller. Migración `20261226000000_anticipos_banco`. | Integración 6/6; todos los asientos cuadran. |

### Pruebas en producción (parte 3)

1. Abrir la orden, cargar servicio y repuestos con precio, guardar y pulsar «Enviar presupuesto (espera aprobación)». Enviar el WhatsApp que se abre. Desde el celular del cliente, abrir el enlace y pulsar **Aprobar presupuesto**. La orden debe pasar a «En reparación» y llegar el aviso a la 🔔.
2. Probar también «No deseo la reparación».
3. Registrar un anticipo por transferencia eligiendo el banco y revisar el **Libro de Bancos**.

## Parte 4 (tercera ronda de pruebas del usuario)

El usuario confirmó que el cliente ya aprueba desde el celular: la orden 1 pasó a «En reparación» con $29.22. Reportó dos problemas de pantalla.

| Commit | Qué |
|---|---|
| `6b37136` | Las **sugerencias de productos** quedaban recortadas por el desplazamiento horizontal de la tabla: ahora flotan sobre la página (portal), se ubican bajo el campo o arriba si no hay espacio, y se manejan con el teclado (↑ ↓ Enter Esc). La casilla «Precio por confirmar» ya no se estira. **Órdenes de servicio en pestañas** por estado, con su cantidad (del resumen del taller, o de lo filtrado), y una grilla que se adapta a la pantalla; en el celular la barra se desplaza y la pestaña elegida queda a la vista. Verificado con capturas a 1200, 1400 y 390 px. |
| `9f89e7a` | **Correo a bodega** cuando hay que pedir un repuesto (además de la campana), en segundo plano. Se apaga en Configuración → Equipos. |

## Parte 5 — avisos automáticos al cliente sin costo

Por costo, el usuario descartó por ahora WhatsApp Business API: unos USD 0,011–0,013 por mensaje de utilidad en «Resto de Latinoamérica», más el trámite con Meta. En su lugar:

- `436663a` — **Notificación push del navegador** (gratis, Web Push estándar):
  - el cliente la activa en la página de su orden con «🔔 Avisarme en este celular»;
  - en iPhone se explica «Agregar a inicio» (`manifest-orden.json` abre su orden);
  - también se envía **correo** si el cliente tiene uno registrado.
- **Se avisa** cuando la orden pasa a espera de aprobación, espera de repuesto, listo o no reparado. El envío va en segundo plano, así que el cambio de estado no espera.
- **Claves VAPID** propias de cada base, con la privada cifrada (requiere `DB_ENCRYPT_KEY`, que ya está en Railway). Las variables `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` tienen prioridad.
- **Opción** en Configuración → Equipos.
- **Pruebas:** unitarias (cifrado real con claves ECDH) e integración 7/7.
- **Para probar en producción:**
  1. Abrir el enlace de una orden en un Android con Chrome y tocar «Avisarme».
  2. Desde AELA, pasar la orden a «Listo».
  3. Debe llegar la notificación al celular, y el correo si el cliente lo tiene.

**Plan de e-commerce** (pedido el mismo día): ver `plan-2026-12-20-tienda-en-linea.md`.

## Sugerencias para hacerlo más PRO (en orden de valor/esfuerzo)

1. ~~Anticipos aplicables en la factura en todas las empresas~~ — **hecho** (`0f1b39c`).
2. ~~Pruebas de integración contra PostgreSQL en el CI~~ — **hecho** (`914a932`). Ampliar con venta en POS, compras y cierre de caja.
3. ~~Monitoreo de errores en producción~~ — **hecho** (`53e39cb`).
4. ~~Anticipo por transferencia con su cuenta bancaria real~~ — **hecho** (`36af647`).
5. Pendientes de fondo ya listados en `estado-proyecto.md`:
   - Sucursales, fases 2 a 4;
   - modo sin conexión en Compras y Caja;
   - verificación en dos pasos;
   - app en terminales;
   - Agente de impresión como `.exe`;
   - WhatsApp automático.
