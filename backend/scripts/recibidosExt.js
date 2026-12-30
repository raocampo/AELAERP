// Envíos de la API externa guardados en ext_api_recibidos.
//
//   Guardar en un archivo (hacerlo ANTES de restaurar una base):
//     node scripts/recibidosExt.js exportar <slug> <desde-ISO> <archivo.json>
//   Volver a procesarlos en el mismo orden:
//     API_URL=https://.../api EXT_API_KEY=... node scripts/recibidosExt.js reprocesar <archivo.json>
//
// Facturas y notas de crédito no se duplican (clave de acceso) y los cobros con
// idPagoExterno tampoco. Los cobros sin idPagoExterno se omiten y se listan.
require('dotenv').config();
const fs = require('fs');

async function exportar(slug, desde, archivo) {
  const fecha = new Date(desde);
  if (!slug || !archivo || isNaN(fecha.getTime())) throw new Error('Uso: exportar <slug> <desde-ISO> <archivo.json>');
  const { getPrismaMaster } = require('../config/prismaMaster');
  const { getTenantPrisma } = require('../config/prismaTenant');
  const tenant = await getPrismaMaster().tenants.findFirst({ where: { slug } });
  if (!tenant) throw new Error(`No existe el tenant ${slug}`);
  const db = await getTenantPrisma(tenant);
  const filas = await db.$queryRaw`
    SELECT "id", "createdAt", "ruta", "cuerpo" FROM ext_api_recibidos
    WHERE "createdAt" >= ${fecha} ORDER BY "id"`;
  fs.writeFileSync(archivo, JSON.stringify(filas, null, 2), { flag: 'wx' });
  console.log(`${filas.length} envíos guardados en ${archivo}`);
}

async function reprocesar(filas, { apiUrl, apiKey, pedir = fetch, avisar = console.log }) {
  const resumen = { procesados: 0, fallidos: [], omitidos: [] };
  for (const fila of filas) {
    if (fila.ruta === '/pagos' && !fila.cuerpo.idPagoExterno) {
      resumen.omitidos.push(fila.id);
      continue;
    }
    const r = await pedir(`${apiUrl}/ext/v1${fila.ruta}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey },
      body: JSON.stringify(fila.cuerpo),
    });
    if (r.ok) resumen.procesados += 1;
    else {
      resumen.fallidos.push(fila.id);
      avisar(`Envío ${fila.id} ${fila.ruta}: HTTP ${r.status} ${await r.text()}`);
    }
  }
  return resumen;
}

async function principal([modo, ...args]) {
  if (modo === 'exportar') return exportar(...args);
  if (modo === 'reprocesar') {
    const { API_URL: apiUrl, EXT_API_KEY: apiKey } = process.env;
    if (!apiUrl || !apiKey || !args[0]) throw new Error('Faltan API_URL, EXT_API_KEY o el archivo');
    const filas = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    console.log(await reprocesar(filas, { apiUrl: apiUrl.replace(/\/$/, ''), apiKey }));
    return undefined;
  }
  throw new Error('Modo: exportar | reprocesar');
}

if (require.main === module) {
  principal(process.argv.slice(2))
    .then(() => process.exit(0))
    .catch((e) => { console.error(e.message); process.exit(1); });
}

module.exports = { reprocesar };
