// Arranque del servidor: prepara la base de datos y solo entonces lo levanta.
//   • Si falla una migración (principal o master), NO arranca: en Railway
//     sigue activa la versión anterior. Para arrancar igual, en una urgencia:
//     ARRANQUE_TOLERAR_ERRORES=on.
//   • Si fallan ajustes de esquema (applySchemaFixes), arranca y avisa (consola,
//     registro de errores y correo a soporte). Con ARRANQUE_ESTRICTO=on, no arranca.
require('dotenv').config();
const { spawnSync } = require('child_process');
const path = require('path');
const { decidirArranque, resumirFallos } = require('../utils/arranque');

const cwd = path.join(__dirname, '..');
const paso = (titulo, comando) => {
  console.log(`\n--- ${titulo} ---`);
  return spawnSync(comando, { cwd, shell: true, stdio: 'inherit' }).status === 0;
};

async function main() {
  const fallos = { migracion: [], ajustes: [] };

  paso('Historial de migraciones', 'node scripts/baselineMigrations.js');
  if (!paso('Migraciones (prisma migrate deploy)', 'npx prisma migrate deploy')) {
    fallos.migracion.push('base principal (prisma migrate deploy)');
  }
  if (!paso('Base master (migrateMaster)', 'node scripts/migrateMaster.js')) {
    fallos.migracion.push('base master (migrateMaster)');
  }
  // Sin base master el script termina con error a propósito: no cuenta como fallo.
  if (process.env.DATABASE_MASTER_URL) {
    paso('Credenciales de empresas', 'node scripts/fixTenantCredentials.js');
  }

  console.log('\n--- Ajustes de esquema (applySchemaFixes) ---');
  try {
    fallos.ajustes = await require('./applySchemaFixes').run();
  } catch (err) {
    fallos.ajustes = [{ base: 'todas', errores: 1, detalle: [err.message] }];
  }

  const decision = decidirArranque(fallos, process.env);
  const resumen = resumirFallos(fallos);
  if (!decision.arrancar) {
    console.error(`\n[arranque] DETENIDO. No se pudo preparar la base de datos.\n${resumen}`);
    process.exit(1);
  }

  console.log('\n--- Iniciando servidor ---');
  require('../server');
  if (decision.avisar) {
    console.error(`\n[arranque] ATENCIÓN: el servidor arrancó con errores en la base de datos.\n${resumen}`);
    require('../utils/monitorErrores').registrar({ metodo: 'ARRANQUE', ruta: 'base de datos', status: 500, mensaje: resumen });
  }
}

main().catch((err) => {
  console.error('[arranque] DETENIDO:', err.message);
  process.exit(1);
});
