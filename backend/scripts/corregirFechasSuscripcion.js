// Ejecutar primero SIN --apply. No se ejecuta automáticamente al arrancar.
// Conserva los valores anteriores en la propia BD; reejecutar es idempotente.
const { Client } = require('pg');
const { fechaSuscripcion } = require('../utils/fechasSuscripcion');
const CAMPOS = {
  tenants: { fechaVencimiento: true, trialExpiresAt: true, fechaActivacion: false },
  suscripciones: { fechaFin: true, fechaInicio: false },
  empresas: { trialExpiresAt: true },
};

async function corregirBase(client, { schema = 'public', aplicar = false } = {}) {
  if (!/^[a-zA-Z_][\w]*$/.test(schema)) throw new Error('Esquema inválido');
  const cambios = [];
  await client.query(aplicar ? 'BEGIN' : 'BEGIN READ ONLY');
  try {
    for (const [tabla, campos] of Object.entries(CAMPOS)) {
      const columnas = await client.query('SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2', [schema, tabla]);
      const existentes = new Set(columnas.rows.map((r) => r.column_name));
      for (const [campo, fin] of Object.entries(campos)) {
        if (!existentes.has(campo)) continue;
        const filas = await client.query(`SELECT "id", "${campo}" AT TIME ZONE 'UTC' AS fecha FROM "${schema}"."${tabla}" WHERE "${campo}" IS NOT NULL${aplicar ? ' FOR UPDATE' : ''}`);
        for (const fila of filas.rows) {
          const anterior = new Date(fila.fecha);
          if (!anterior.toISOString().endsWith('T00:00:00.000Z')) continue;
          const nueva = fechaSuscripcion(anterior, fin);
          cambios.push({ schema, tabla, id: fila.id, campo, anterior: anterior.toISOString(), nueva: nueva.toISOString() });
          if (!aplicar) continue;
          await client.query(`CREATE TABLE IF NOT EXISTS "${schema}"."aela_fechas_suscripcion_respaldo" (
            tabla TEXT NOT NULL, id INTEGER NOT NULL, campo TEXT NOT NULL, anterior TIMESTAMP(3) NOT NULL,
            nueva TIMESTAMP(3) NOT NULL, corregidoEn TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (tabla,id,campo))`);
          const anteriorSql = anterior.toISOString().replace('T', ' ').replace('Z', '');
          const nuevaSql = nueva.toISOString().replace('T', ' ').replace('Z', '');
          await client.query(`INSERT INTO "${schema}"."aela_fechas_suscripcion_respaldo" (tabla,id,campo,anterior,nueva) VALUES ($1,$2,$3,$4::timestamp,$5::timestamp) ON CONFLICT DO NOTHING`, [tabla, fila.id, campo, anteriorSql, nuevaSql]);
          await client.query(`UPDATE "${schema}"."${tabla}" SET "${campo}"=$1::timestamp WHERE id=$2 AND "${campo}"=$3::timestamp`, [nuevaSql, fila.id, anteriorSql]);
        }
      }
    }
    await client.query('COMMIT');
    return cambios;
  } catch (e) { await client.query('ROLLBACK'); throw e; }
}

async function ejecutar({ aplicar = false } = {}) {
  const resultados = [];
  const visitar = async (config, etiqueta, schema) => {
    const client = new Client(config);
    await client.connect();
    try {
      const cambios = await corregirBase(client, { schema, aplicar });
      resultados.push({ base: etiqueta, cambios });
      return client;
    } finally { await client.end(); }
  };
  if (process.env.DATABASE_URL) await visitar({ connectionString: process.env.DATABASE_URL }, 'principal', 'public');
  if (process.env.DATABASE_MASTER_URL) {
    await visitar({ connectionString: process.env.DATABASE_MASTER_URL }, 'master', 'aela_master');
    const master = new Client({ connectionString: process.env.DATABASE_MASTER_URL });
    await master.connect();
    try {
      const { rows } = await master.query('SELECT slug,"dbHost","dbPort","dbName","dbUser","dbPass" FROM aela_master.tenants');
      const { descifrar } = require('../utils/cifrado');
      for (const tenant of rows) await visitar({ host: tenant.dbHost || 'localhost', port: tenant.dbPort || 5432, database: tenant.dbName, user: tenant.dbUser || 'postgres', password: descifrar(tenant.dbPass) }, `tenant:${tenant.slug}`, 'public');
    } finally { await master.end(); }
  }
  if (!resultados.length) throw new Error('Configure DATABASE_URL o DATABASE_MASTER_URL');
  return resultados;
}

if (require.main === module) {
  require('dotenv').config();
  const args = process.argv.slice(2);
  if (args.some((a) => !['--apply', '--dry-run'].includes(a)) || (args.includes('--apply') && args.includes('--dry-run'))) throw new Error('Use --dry-run (predeterminado) o --apply');
  ejecutar({ aplicar: args.includes('--apply') }).then((r) => console.log(JSON.stringify({ aplicado: args.includes('--apply'), bases: r }, null, 2))).catch((e) => { console.error('No se completó la corrección de fechas:', e.message); process.exitCode = 1; });
}
module.exports = { corregirBase, ejecutar };
