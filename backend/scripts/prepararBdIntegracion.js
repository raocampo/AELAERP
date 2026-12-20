// Recrea desde cero la BD de pruebas de integración (test-integracion/):
// borra y crea la base de DATABASE_URL, aplica todas las migraciones y
// applySchemaFixes. Por seguridad SOLO corre si el nombre de la base
// contiene "ci", "test" o "integracion".
const { execSync } = require('child_process');
const path = require('path');
const { Client } = require('pg');

(async () => {
  const url = new URL(process.env.DATABASE_URL || '');
  const nombre = url.pathname.replace(/^\//, '');
  if (!/(^|_)(ci|test|integracion)(_|$)/i.test(nombre)) {
    console.error(`[integracion] Me niego a borrar la base "${nombre}": su nombre debe contener ci, test o integracion.`);
    process.exit(1);
  }
  const admin = new URL(url.toString());
  admin.pathname = '/postgres';
  const c = new Client({ connectionString: admin.toString() });
  await c.connect();
  await c.query(`DROP DATABASE IF EXISTS "${nombre}" WITH (FORCE)`);
  await c.query(`CREATE DATABASE "${nombre}"`);
  await c.end();
  const cwd = path.join(__dirname, '..');
  const env = { ...process.env, DATABASE_MASTER_URL: '' };
  execSync('npx prisma migrate deploy', { cwd, env, stdio: 'inherit' });
  execSync('node scripts/applySchemaFixes.js', { cwd, env, stdio: 'inherit' });
  console.log(`[integracion] Base "${nombre}" lista.`);
})().catch((e) => { console.error(e); process.exit(1); });
