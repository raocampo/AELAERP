# Fase 5 del módulo Equipos: QR de consulta, serie opcional, mantenimiento preventivo y reportes (2026-12-19)

Cierra la fase 5 de `plan-2026-12-17-modulo-equipos-servicio-tecnico.md`
(reportes del §6.9, página pública del estado de la orden, mantenimiento
preventivo), más los pedidos del usuario para el taller.

## 1. Pedidos del usuario

1. **Número de serie opcional en equipos de servicio.** A veces la etiqueta se
   borra.
   - En la nueva orden hay un botón «El equipo no tiene número de serie» y, en el formulario del equipo, la casilla del mismo nombre.
   - AELA genera un **código interno `SS-XXXXXXXX`**, único por empresa, y lo guarda como identificador `interno`. Sale en la orden y sirve para buscar el equipo la próxima vez.
   - Si además se conoce el IMEI u otro dato, se valida y queda como identificador principal.
   - Solo vale para equipos de clientes. El stock propio sigue exigiendo su IMEI/serie real.
2. **QR para que el cliente consulte su reparación.**
   - La copia del cliente de la orden impresa lleva el QR a la derecha de los datos, en el recuadro que marcó el usuario en la foto.
   - El QR abre `/estado-orden/{código}`, o `/estado-orden/{slug}/{código}` en instalaciones multiempresa.
   - Es una página pública, pensada para el celular. Muestra:
     - el estado en lenguaje del cliente y una línea de tiempo (recibido → revisión → reparación → listo → entregado) con las fechas;
     - el valor a pagar cuando la orden está lista y la fecha límite para retirar el equipo;
     - el presupuesto, si espera aprobación;
     - la garantía del servicio después de la entrega;
     - un botón para escribir por WhatsApp a la empresa.
   - Desde esa página el cliente puede **imprimir o guardar en PDF** su orden de ingreso.
3. **Orden de ingreso por WhatsApp.**
   - El mensaje de «equipo recibido» ahora lleva la orden completa: número, fecha, equipo, serie o código interno, motivo, accesorios, estado físico, entrega estimada, valor estimado y código, más el enlace a la página de consulta.
   - Los demás avisos agregan el enlace al final.
   - En el detalle de la orden están los botones «🔗 Página del cliente» y «📋» (copiar el enlace).

## 2. Fase 5 del plan

- **Mantenimiento preventivo.**
  - Al entregar una orden de tipo MANTENIMIENTO se agenda `equipos.proximoMantenimiento` a N meses. N es la opción `mesesMantenimientoPreventivo`: 6 por defecto, 0 = no agendar.
  - También se agenda o se quita en la ficha del equipo del cliente.
  - La pantalla *Mantenimientos preventivos* lista los vencidos y los próximos. «Recordar» abre WhatsApp y queda registrado: evento WHATSAPP y `mantenimientoAvisadoEn`.
- **Reportes** (`/api/equipos-reportes`, pantalla *Reportes de equipos*), con exportación a Excel y PDF:
  - stock por producto, condición y grado;
  - antigüedad del stock por rangos;
  - cuadre entre el stock del inventario y las unidades registradas;
  - margen por unidad vendida: el precio es el del evento VENTA, sin IVA y sin el descuento general; el costo ya incluye el reacondicionamiento;
  - garantías vigentes y por vencer (30 días);
  - órdenes de servicio, con resumen por estado y técnico, tiempo promedio hasta «listo» y equipos abandonados;
  - trade-ins del período.

## 3. Seguridad de la página pública

- **Credencial:** el código de consulta, de 10 caracteres aleatorios (unos 50 bits), único en toda la instalación. Se pide sin iniciar sesión.
- **Límite:** 40 consultas por IP cada 10 minutos.
- **Datos protegidos:** la cédula y el IMEI/serie salen enmascarados (solo los últimos 4 dígitos). Nunca se muestran el teléfono, el correo ni la clave de desbloqueo.
- **Interruptor:** la opción `consultaPublicaHabilitada` (activa por defecto) apaga la página y el QR. Con el módulo Equipos apagado, la página responde «no disponible».
- **QR:** lo genera el backend (`POST /servicio-tecnico/ordenes/:id/qr-consulta`) solo si la URL termina en el código de esa orden.

## 4. Cambios técnicos

- **Migración** `20261223000000_equipos_mantenimiento`: agrega `equipos.proximoMantenimiento` y `mantenimientoAvisadoEn`, con su índice. Se registró en `applySchemaFixes.js`.
- **Backend:**
  - nuevos: `routes/consultaOrden.js` (`/api/consulta-orden`), `routes/equiposReportes.js`, `utils/equiposReportes.js`;
  - cambios en `utils/equipos.js` (código interno), `utils/equiposOpciones.js` y `routes/servicioTecnico.js` (mantenimiento al entregar, QR, mantenimientos).
- **Frontend:**
  - nuevos: `EstadoOrdenPublica.jsx/.css`, `MantenimientosPreventivos.jsx`, `ReportesEquipos.jsx`;
  - cambios en `NuevaOrdenServicio.jsx`, `DetalleOrdenServicio.jsx`, `FichaEquipo.jsx`, `equiposUtils.js` (orden impresa con QR, mensajes, URL), configuración, menú, rutas y ayuda.
- **Pruebas:**
  - backend: `test/equiposFase5.test.js` (12). La suite completa pasa 409/409;
  - frontend: 4 pruebas nuevas en `equiposUtils.test.js`. El total pasa 53/53.

## 5. Pendientes / ideas

- ~~Etiqueta adhesiva con el código interno, para pegarla en el equipo sin serie.~~ Hecho: ver `pendientes-2026-12-19-etiqueta-importar-xml-paginacion.md`.
- Aviso automático, sin que el usuario lo envíe, cuando la orden pasa a «listo». Requiere la API de WhatsApp Business.
- El margen por unidad no prorratea el descuento general de la factura.
