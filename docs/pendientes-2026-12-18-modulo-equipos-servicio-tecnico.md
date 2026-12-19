# Módulo Equipos y Servicio Técnico: fases 0, 2 y 3 (2026-12-18)

Plan de origen: `plan-2026-12-17-modulo-equipos-servicio-tecnico.md`. El
usuario autorizó implementarlo con dos condiciones:
- se activa por cliente, igual que el módulo Restaurante;
- la página web anuncia los módulos especializados.

## Activación (igual que Restaurante)

- `configuracion_sistema.equiposHabilitado` viene apagado por defecto. No
  depende del plan ni de `modulosContratados`, igual que
  `restauranteHabilitado`.
- Se activa en Configuración del sistema → **Equipos y Servicio Técnico**.
- `equiposOpciones` (JSON, normalizado en `utils/equiposOpciones.js`) guarda:
  - ~~el rubro~~ (quitado el mismo día: ver `pendientes-2026-12-18-fase1-imei-compras-ventas.md` §5);
  - si el taller está activo;
  - si las garantías están activas;
  - si se pide la clave de desbloqueo;
  - los días de garantía del servicio;
  - los días para considerar un equipo abandonado;
  - las condiciones del comprobante de recepción.
- Con el módulo apagado:
  - `/api/equipos` y `/api/servicio-tecnico` responden 403 (`requiereModulo`);
  - el menú y las rutas no aparecen (`ModuleRoute moduleKey="equipos"`).

## Qué se implementó

| Fase del plan | Estado |
|---|---|
| 0. Base: interruptor, tipos de equipo con plantillas, unidades por IMEI/serie, historial, buscador, cuadre | ✅ |
| 1. Series dentro de compras/facturas/POS, IMEI en el XML y RIDE | ⏳ pendiente (toca el XML del SRI) |
| 2. Taller: órdenes de servicio de principio a fin | ✅ (sin anticipos ni fotos) |
| 3. Garantías: consulta por IMEI, fecha de garantía, orden tipo GARANTÍA | ✅ (venta registrada a mano en la ficha) |
| 4. Trade-in y reacondicionamiento | ⏳ pendiente (requiere validar con el contador) |
| 5. Reportes, página pública de consulta, mantenimiento preventivo | ⏳ pendiente; el aviso de equipos abandonados ya existe |

### Backend

- **Migración** `20261218000000_equipos_servicio_tecnico`, idempotente y
  también aplicada por `applySchemaFixes.js` a las bases de los tenants.
  - Solo agrega tablas y columnas: `equipos_tipos`, `equipos`,
    `equipos_identificadores` (índice único por empresa y valor, para que no
    se repita ni el IMEI 2), `equipos_eventos` y `ordenes_servicio`.
  - En `configuracion_sistema`: `equiposHabilitado` y `equiposOpciones`.
  - No se tocó `productos_servicios`, `stockActual` ni el kárdex.
- **`utils/equipos.js`**:
  - plantillas (celulares, computadoras, electrodomésticos, genérico);
  - validación del IMEI (15 dígitos con dígito verificador, algoritmo de
    Luhn);
  - identificadores y garantía (suma de meses respetando el fin de mes);
  - transiciones de estado de las órdenes;
  - ítems y totales;
  - código de consulta;
  - `crearEquipo` y `registrarEvento`.
- **`routes/equipos.js`** (`/api/equipos`):
  - tipos y plantillas, listado y filtros;
  - `buscar` (exacto, para el lector o la cámara);
  - `cuadre` (unidades en stock contra `stockActual`);
  - ficha con historial, alta, edición y notas;
  - `estado`: vendido con garantía, devolución, baja, reservado…
- **`routes/servicioTecnico.js`** (`/api/servicio-tecnico`):
  - resumen (incluye equipos abandonados), técnicos, listado y detalle;
  - recepción: equipo existente o nuevo, una sola orden abierta por equipo,
    número secuencial con reintento si dos recepciones chocan;
  - diagnóstico e ítems, estados, aprobación del presupuesto;
  - `entregar`: con factura o nota de venta enlazada, o sin cobro con motivo;
  - `anular`.
- **Clave de desbloqueo:**
  - se guarda cifrada (`utils/cifrado.js`) y nunca viaja en la orden;
  - `GET /ordenes/:id/clave` es solo para técnicos y deja el evento
    `CLAVE_CONSULTADA`;
  - se borra al entregar o anular.
- **El stock propio no entra al taller** hasta venderse. El
  reacondicionamiento queda para la fase 4.
- **Rol nuevo `tecnico`** ("Técnico") y permisos nuevos:

  | Permiso | Uso |
  |---|---|
  | `equipos.ver` | Buscar y ver fichas e historial |
  | `equipos.gestionar` | Registrar stock propio, editar fichas, marcar vendido o baja |
  | `equipos.administrar` | Tipos de equipo |
  | `servicio.recepcion` | Recibir equipos en el taller |
  | `servicio.tecnico` | Diagnosticar, reparar y ver la clave |
  | `servicio.entregar` | Entregar y anular órdenes |

  Están en el backend y en su espejo del frontend, y aparecen en "Permisos
  adicionales" de los usuarios.

### Frontend (`components/Equipos/`)

- **Menú "Equipos y Servicio Técnico"**: Órdenes de servicio, Equipos y Tipos
  de equipo.
- **Equipos:**
  - búsqueda por IMEI o serie con lector o cámara;
  - registro del stock, con la opción "registrar otra igual";
  - cuadre con el inventario;
  - ficha con historial, cambio de estado (vendido con garantía, devolución,
    baja), edición y notas.
- **Tipos de equipo:** se crean desde una plantilla. En cada tipo se editan los
  identificadores, las características y los meses de garantía.
- **Taller:**
  - tablero por estados, con aviso de equipos abandonados;
  - recepción con cliente (también se puede crear uno nuevo) y equipo
    (búsqueda por IMEI o equipo nuevo);
  - comprobante de recepción imprimible (dos copias, con las condiciones);
  - detalle con diagnóstico, repuestos del catálogo y mano de obra, estados,
    respuesta del cliente y aviso por WhatsApp (enlace `wa.me` que envía el
    usuario).
- **Entrega con cobro:** "Cobrar en el POS" usa el mismo mecanismo que "Cobrar
  mesa".
  - `PuntoVenta.jsx` recibe `ordenServicioParaCobrar`, con los ítems y el
    cliente.
  - Al emitir llama a `POST /ordenes/:id/entregar`.
  - Los repuestos se descuentan del inventario por la venta, como siempre.
  - Sin esta navegación el POS no cambia.
- **Configuración del sistema:** sección con el interruptor y las opciones del
  módulo.
- **Ayuda:** sección "Equipos y Servicio Técnico".

### Página web (`landing/`)

- Grilla "Módulos": se agregan Restaurante y Equipos y Servicio Técnico.
- Nueva sección **"Módulos especializados"** (`#modulos-especializados`), con
  las dos tarjetas.
- Nota en planes: "se activan según tu negocio".
- Pregunta frecuente nueva sobre restaurantes y talleres.
- Formulario de demo: opciones "Módulo Restaurante" y "Módulo Equipos y
  Servicio Técnico". El acuse al visitante no las nombra porque no están en la
  lista de planes, así que el texto sigue siendo genérico; el correo de ventas
  sí muestra la opción elegida.

## Pruebas

- **Backend:** 358/358. `test/equipos.test.js` agrega 11 pruebas, con BD
  simulada en memoria y sin el SRI:
  - IMEI;
  - identificadores;
  - garantía;
  - transiciones;
  - el interruptor apagado por defecto y el 403 con el módulo apagado;
  - IMEI duplicado, también el IMEI 2;
  - cliente de otra empresa;
  - el flujo completo del taller (clave cifrada, aprobación, entrega con
    factura e historial);
  - stock propio y anulación;
  - rol técnico.
- **Frontend:** eslint limpio, build OK, vitest 43/43.

## Pendiente / próximos pasos

1. ~~**Fase 1: series en compras y ventas.**~~ Hecho el 2026-12-18 (`pendientes-2026-12-18-fase1-imei-compras-ventas.md`).
   - Pedir el IMEI en la línea de compra, factura, nota de venta y POS para
     productos con `controlSerie`.
   - Imprimir el IMEI en `detallesAdicionales` del XML y en el RIDE.
   - La prueba de regresión debe verificar que el XML sin series queda
     idéntico.
   - Hasta entonces, la venta se registra en la ficha (Cambiar estado →
     Vendido).
2. **Fase 4: trade-in y reacondicionamiento.** Implementada el 2026-12-18
   (ver `pendientes-2026-12-18-tradein-reacondicionamiento.md`). Falta
   validar con el contador el IVA, la forma de pago y el asiento.
3. **Otros pendientes del taller:**
   - anticipo del cliente al recibir;
   - ~~fotos del equipo al recibir y al entregar~~ (hecho, taller 2026-12-18);
   - ~~página pública de consulta con `codigoConsulta`~~ (hecho, fase 5).
4. **Reportes:** hechos en la fase 5, salvo los tiempos por técnico.
   - antigüedad del stock;
   - margen por unidad;
   - garantías por vencer;
   - tiempos por técnico.
5. **App móvil:** hoy el módulo solo está en el sistema web. Se puede agregar a
   la app cuando el cliente lo pida (escaneo de IMEI con la cámara ya
   disponible).
