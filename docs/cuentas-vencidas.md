# Cuentas vencidas y acceso de consulta

Integración local de enero de 2027 sobre main actualizado: conserva
mantenimiento, cabeceras y Buzón actual. Agrega las consultas nuevas de
facturas sin correo, stock, primeros pasos y control tributario al manifiesto
de lectura. Reenviar correo sigue bloqueado. Los cambios visuales de Caja
Diaria y Buzón se entregan como parches privados a la sesión principal que
reserva esos archivos; el servidor ya bloquea sus escrituras.

Una cuenta con plan o prueba vencidos mantiene acceso de consulta sin límite temporal. Puede iniciar sesión, cambiar de empresa o contraseña y solicitar la renovación. Las cuentas suspendidas siguen bloqueadas; actualizar su fecha o aprobar una renovación no elimina por sí solo la suspensión.

El servidor responde a las operaciones no disponibles con HTTP 402 y código `SOLO_LECTURA`. Las consultas y excepciones se registran explícitamente en `backend/data/rutasSoloLectura.json`. La autorización distingue la plantilla real de la ruta: agregar una ruta, incluso GET, no la habilita para cuentas vencidas. Los permisos del usuario y el alcance por empresa siguen siendo necesarios.

La revisión incluye consultas POST, generación de archivos, API externa, MCP y enlaces públicos. La consulta SRI de clientes/proveedores solo se permite con `guardar=0`; no actualiza el directorio compartido durante el acceso de lectura. Las consultas de configuración y catálogos omiten inicializaciones automáticas.

Las respuestas publican `X-AELA-Acceso` y `X-AELA-Vencimiento`. Web y móvil muestran el aviso de vencimiento y una acción de renovación; los controles de escritura se identifican expresamente con `AccionEscritura`. La UI vuelve a comprobar el estado mientras está en lectura. La autorización efectiva siempre se realiza en el servidor.

Una respuesta 402 pausa la sincronización del POS y conserva el cuerpo y la identidad de cada operación pendiente. No se marca como rechazo definitivo. Al recuperar acceso normal, se reanuda la cola. No se registran operaciones nuevas sin conexión si el equipo ya conoce el vencimiento.

La cola SRI puede completar comprobantes emitidos antes de vencer; comprueba su fecha de creación frente al vencimiento. No procesa comprobantes posteriores ni cuentas suspendidas, y no envía correos durante el acceso de lectura. Si una cuenta marcada vencida no tiene una fecha de corte registrada, sus pendientes necesitan que se establezca esa fecha para comprobar el criterio. El worker de régimen no modifica cuentas vencidas.

En SaaS, master es la autoridad de vigencia. Esto evita que campos históricos de prueba en empresas vuelvan a bloquear una cuenta ya renovada. En monoinstancia se evalúa el período de prueba de la empresa activa. No se alteran cupos anuales ni el cifrado.

## Fechas y datos anteriores

Una fecha civil de vencimiento `2026-12-29` significa hasta `2026-12-30T04:59:59.999Z`, final de ese día en Ecuador continental. La activación civil comienza a las `05:00:00Z`. Los meses se suman sobre el calendario de Ecuador, ajustando el día a fin de mes cuando es necesario. Los instantes explícitos que no corresponden al formato histórico de medianoche UTC conservan su hora.

El formulario y las listas de SuperAdmin conservan el día elegido. Las comparaciones aceptan las fechas civiles históricas guardadas a medianoche UTC y evitan que corten anticipadamente.

Para corregir físicamente los datos se entrega `backend/scripts/corregirFechasSuscripcion.js`. **No se ejecuta automáticamente al arrancar.** Revisar primero:

```sh
node scripts/corregirFechasSuscripcion.js --dry-run
```

Con respaldo de las BD y después de revisar las filas candidatas, ejecutar `--apply` en el entorno autorizado. Recorre principal, master y tenants configurados. Conserva anterior/nueva fecha en `aela_fechas_suscripcion_respaldo`, usa una transacción por base y es idempotente. Revisar cualquier medianoche UTC que pudiera representar un instante real antes de aplicar: ese dato no permite distinguir por sí solo su origen. Una fecha corregida no debe volver a editarse con herramientas que la conviertan a UTC antes de enviar el día civil.

Para revertir una corrección, usar las filas de respaldo de forma selectiva y solo si la fecha actual sigue coincidiendo con la fecha corregida. No sobrescribir renovaciones posteriores ni restaurar una BD completa sobre operaciones nuevas. El script no ha sido ejecutado contra producción por esta entrega.

## Verificación

Las pruebas cubren fechas en distintas zonas horarias y fin de mes, cuentas normales/vencidas/suspendidas, rutas nuevas, consultas POST, enlaces públicos, API externa y MCP, sesión y renovación, conservación de ventas pendientes y cola SRI. La integración usa PostgreSQL aislado y proveedores simulados; nunca realiza pagos ni envíos fiscales o correos reales.
