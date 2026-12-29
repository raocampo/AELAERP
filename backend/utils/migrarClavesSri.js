const { cifrar, descifrar } = require('./cifrado');

// Backfill idempotente; nunca registra valores ni usa funciones criptográficas en SQL.
// Con rotar=true también permite completar una rotación antes de retirar la clave anterior.
async function cifrarClavesSri(client, { rotar = false, soloActual = false, aplicar = true } = {}) {
  const { rows } = await client.query('SELECT id, "claveCertificado" FROM configuracion_sri WHERE "claveCertificado" IS NOT NULL');
  let modificadas = 0;
  for (const fila of rows) {
    if (fila.claveCertificado.startsWith('enc:') && !rotar && !soloActual) continue;
    const texto = descifrar(fila.claveCertificado, { permitirClaveAnterior: !soloActual });
    if (soloActual) {
      if (!fila.claveCertificado.startsWith('enc:')) throw new Error('Hay credenciales SRI pendientes de cifrar');
      continue;
    }
    const nueva = cifrar(texto);
    if (aplicar) {
      const resultado = await client.query('UPDATE configuracion_sri SET "claveCertificado"=$1 WHERE id=$2 AND "claveCertificado"=$3', [nueva, fila.id, fila.claveCertificado]);
      modificadas += resultado.rowCount;
    } else modificadas++;
  }
  return { revisadas: rows.length, modificadas };
}

module.exports = { cifrarClavesSri };
