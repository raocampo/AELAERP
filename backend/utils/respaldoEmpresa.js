// Respaldo descargable de los datos de UNA empresa. Se arma desde el catálogo
// de PostgreSQL para incluir también las tablas que no están en schema.prisma:
// las que tienen "empresaId" y las que cuelgan de ellas por llave foránea.
// Es una copia de consulta y traslado: no incluye contraseñas ni firma y no
// sirve para restaurar el sistema por sí sola.
const AdmZip = require('adm-zip');

// «firma(?!do)» conserva el XML firmado, que es el comprobante del cliente.
const SENSIBLE = /passw|contrase|secret|token|p12|certificado|firma(?!do)|api_?key|desbloqueo|patron|hash|^clave$|^pin$|smtppass|^auth$|p256dh/i;

const id = (nombre) => `"${String(nombre).replace(/"/g, '""')}"`;

function sinSecretos(valor) {
  if (Array.isArray(valor)) return valor.map(sinSecretos);
  if (!valor || typeof valor !== 'object' || valor instanceof Date || typeof valor.toFixed === 'function' || Buffer.isBuffer(valor)) return valor;
  return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, SENSIBLE.test(k) && v != null ? '(no incluido)' : sinSecretos(v)]));
}

/**
 * Qué se exporta y con qué filtro. `columnas`: [{tabla, columna}];
 * `llaves`: [{tabla, columna, padre, columnaPadre}] (llaves de una sola columna).
 */
function planRespaldo(columnas, llaves) {
  const plan = new Map();
  const tablas = [...new Set(columnas.map((c) => c.tabla))].sort();
  for (const t of tablas) {
    if (t === 'empresas') plan.set(t, '"id" = $1');
    else if (columnas.some((c) => c.tabla === t && c.columna === 'empresaId')) plan.set(t, '"empresaId" = $1');
  }
  // Hijas sin "empresaId". No se cuelga de usuarios (pueden trabajar en varias
  // empresas) ni de empresas.
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const t of tablas) {
      if (plan.has(t)) continue;
      const llave = llaves.filter((l) => l.tabla === t && l.padre !== 'usuarios' && l.padre !== 'empresas' && plan.has(l.padre))
        .sort((a, b) => a.columna.localeCompare(b.columna))[0];
      if (!llave) continue;
      plan.set(t, `${id(llave.columna)} IN (SELECT ${id(llave.columnaPadre)} FROM ${id(llave.padre)} WHERE ${plan.get(llave.padre)})`);
      cambio = true;
    }
  }
  return { plan, omitidas: tablas.filter((t) => !plan.has(t) && t !== '_prisma_migrations') };
}

async function crearRespaldo(db, empresaId) {
  const columnas = await db.$queryRawUnsafe(`
    SELECT c.table_name::text AS tabla, c.column_name::text AS columna FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = current_schema() AND t.table_type = 'BASE TABLE'`);
  const llaves = await db.$queryRawUnsafe(`
    SELECT h.relname::text AS tabla, a.attname::text AS columna, p.relname::text AS padre, b.attname::text AS "columnaPadre"
    FROM pg_constraint k
    JOIN pg_class h ON h.oid = k.conrelid
    JOIN pg_class p ON p.oid = k.confrelid
    JOIN pg_namespace n ON n.oid = h.relnamespace AND n.nspname = current_schema()
    JOIN pg_attribute a ON a.attrelid = h.oid AND a.attnum = k.conkey[1]
    JOIN pg_attribute b ON b.attrelid = p.oid AND b.attnum = k.confkey[1]
    WHERE k.contype = 'f' AND array_length(k.conkey, 1) = 1`);
  const { plan, omitidas } = planRespaldo(columnas, llaves);

  const zip = new AdmZip();
  const conteo = {};
  for (const [tabla, filtro] of plan) {
    const filas = await db.$queryRawUnsafe(`SELECT * FROM ${id(tabla)} WHERE ${filtro}`, empresaId);
    if (!filas.length) continue;
    conteo[tabla] = filas.length;
    const json = JSON.stringify(sinSecretos(filas), (_k, v) => (typeof v === 'bigint' ? String(v) : v), 1);
    zip.addFile(`datos/${tabla}.json`, Buffer.from(json, 'utf8'));
  }
  zip.addFile('LEEME.json', Buffer.from(JSON.stringify({
    generado: new Date().toISOString(),
    empresaId,
    aviso: 'Copia de los datos de la empresa. No incluye contraseñas, firma electrónica ni archivos adjuntos, y no restaura el sistema por sí sola.',
    registrosPorTabla: conteo,
    tablasNoIncluidas: omitidas,
  }, null, 2), 'utf8'));
  return zip.toBuffer();
}

module.exports = { crearRespaldo, planRespaldo, sinSecretos };
