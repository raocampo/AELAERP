# Almacenamiento local de respaldos y certificados

Los respaldos nuevos de `npm run db:backup` se guardan fuera del repositorio. En Windows, el destino predeterminado es `%LOCALAPPDATA%\AELA\backups`; en otros entornos de desarrollo es `~/.local/share/AELA/backups`. Puede elegirse una carpeta protegida mediante `DB_BACKUP_DIR`.

Los archivos anteriores se trasladaron al archivo local de respaldos; el índice de traslado conserva las rutas relativas y las sumas SHA-256. El directorio de trabajo de la revisión del 28 de diciembre se conserva en su ubicación original. Las rutas concretas y la verificación están registradas en el seguimiento privado, fuera de Git.

Los certificados nuevos se conservan en la base de datos con su contraseña cifrada. Los certificados de archivo heredados pueden residir fuera del repositorio: su ruta absoluta se guarda en la configuración local. No copiar certificados ni volcados a carpetas sincronizadas o al repositorio. Para trasladar uno heredado, verificar su copia y la lectura desde la nueva ruta antes de retirar el original.

Los respaldos de producción requieren un destino persistente protegido y una prueba de restauración. El valor temporal usado por la configuración de producción no sustituye una política de respaldo y retención. Esta sesión no cambió la configuración de producción.
