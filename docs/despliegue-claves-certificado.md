# Despliegue y reversión de las claves del certificado

Este documento describe el comportamiento actual. No cambia el cifrado ni la política del cupo anual.

## Cuándo se cifran las claves existentes

`start.sh` y `npm start` ejecutan `scripts/applySchemaFixes.js` durante el arranque. Ese script realiza el backfill de las claves de certificado existentes **solo al arrancar y si existe DB_ENCRYPT_KEY**. La clave debe ser válida y coincidir con la configuración prevista. No es un paso manual separado del arranque ni una tarea periódica.

Si falta DB_ENCRYPT_KEY, se omite ese backfill. La carga de un certificado nuevo sí necesita una clave válida porque la contraseña se cifra al guardar la carga. La lectura admite registros antiguos en claro y registros cifrados; la versión de código anterior a este cambio solo admite los antiguos en claro.

## Antes de desplegar

1. Definir una ventana de mantenimiento, revisar las variables del servidor sin imprimirlas y comprobar la versión Node/Chromium prevista.
2. Respaldar las bases principal, master y de tenants que puedan verse afectadas, y conservar la configuración de claves en un almacén seguro. Verificar una restauración en un entorno aislado.
3. Registrar la versión anterior y el momento del respaldo. Probar el arranque con una copia: verificar la migración idempotente y la firma con certificado de pruebas.
4. Autorizar el despliegue. El arranque del código nuevo puede modificar las claves existentes automáticamente; no dejar esta comprobación para después de abrir la operación normal.

## Reversión

Volver únicamente al código anterior puede romper la firma: ese código no sabe leer claves cifradas. El plan de reversión debe contemplar también los datos de configuración del certificado, con respaldo y revisión de un responsable. Si ya hubo operaciones nuevas, no restaurar toda la base de manera que se pierdan esas operaciones. Mantener la ventana de mantenimiento hasta validar el resultado y documentar cómo recuperar los datos de configuración afectados.

No retirar ni reemplazar las claves de cifrado antes de revisar todos los datos que dependen de ellas. No se han realizado respaldos ni cambios de producción en esta revisión; esa ejecución requiere autorización.
