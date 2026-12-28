# Propuesta de unificación del arranque

Estado: propuesta para revisar antes de cambiar el arranque o desplegar. La configuración de CI ya usa `AELA_EDITION` y Node.js 24.

Situación actual del cifrado de claves existentes: el backfill se ejecuta al arrancar mediante applySchemaFixes.js, solo si está configurada DB_ENCRYPT_KEY. Véase el [procedimiento de respaldo y reversión](despliegue-claves-certificado.md) antes de desplegar.

## Resultado propuesto

`npm start` y `start.sh` deben ejecutar el mismo orquestador de Node.js. El shell quedaría reducido a `exec npm start`, sin repetir migraciones ni mantenimiento. El orquestador ejecutaría cada paso en orden, comprobaría su código de salida y arrancaría `server.js` solo cuando todos hayan terminado correctamente.

Orden propuesto:

1. Validar las variables requeridas sin imprimir credenciales ni URLs de conexión.
2. Aplicar `prisma migrate deploy` a la base principal. El baseline se revisaría como operación de mantenimiento explícita, con respaldo previo.
3. Ejecutar `migrateMaster.js` solo cuando la configuración master corresponda a esta instalación.
4. Aplicar las correcciones idempotentes y el backfill de credenciales a las bases previstas.
5. Arrancar el servidor conservando señales y códigos de salida.

`migrateMaster.js` y `applySchemaFixes.js` necesitan informar un fallo al proceso invocador; actualmente capturan errores y pueden finalizar sin un código de fallo. La reparación de credenciales de tenants debe pasar a mantenimiento explícito, con comprobación previa y respaldo, en lugar de ejecutarse en cada arranque.

## Validación y publicación

Antes de activar la propuesta: probar una base desechable, simular el fallo de cada paso y verificar que el servidor no arranca; comprobar también el arranque correcto y el cierre por señal. Validar Node.js 24 y Chromium en Linux.

Elegir una sola configuración Nixpacks según el directorio raíz configurado en Railway. Conservar la actual hasta comprobar esa configuración. El cambio de comando en Railway, el despliegue y las migraciones de producción requieren autorización y una ventana de mantenimiento con respaldo verificado.
