// Solo lectura: comprobantes anulados cuyo movimiento sigue sumando en el Libro
// de Bancos porque se anularon antes de existir la contrapartida.
// Uso: DATABASE_URL=<base a revisar> node scripts/listarAnuladosSinContrapartida.js
const { PrismaClient } = require('@prisma/client');

async function listarAnuladosSinContrapartida(db) {
  return db.$queryRaw`
    SELECT c."empresaId", b.nombre AS cuenta, c.numero, m.fecha, m.debe, m.haber,
           (m.haber - m.debe) AS "faltaEnSaldo"
    FROM "comprobantes_bancarios" c
    JOIN "movimientos_bancarios" m ON m.id = c."movimientoId"
    JOIN "bancos" b ON b.id = m."bancoId"
    WHERE c.estado = 'ANULADO'
      AND NOT EXISTS (
        SELECT 1 FROM "movimientos_bancarios" x
        WHERE x."bancoId" = m."bancoId" AND x.numero = m.numero AND x.concepto LIKE '[ANULACIÓN]%'
      )
    ORDER BY c."empresaId", b.nombre, m.fecha`;
}

if (require.main === module) {
  const db = new PrismaClient();
  listarAnuladosSinContrapartida(db)
    .then((filas) => {
      console.table(filas.map((f) => ({
        empresa: f.empresaId, cuenta: f.cuenta, comprobante: f.numero,
        fecha: f.fecha.toISOString().slice(0, 10), debe: Number(f.debe), haber: Number(f.haber),
        faltaEnSaldo: Number(f.faltaEnSaldo),
      })));
      console.log(`${filas.length} comprobante(s) anulado(s) sin contrapartida.`);
    })
    .catch((error) => { console.error(error.message); process.exitCode = 1; })
    .finally(() => db.$disconnect());
}

module.exports = { listarAnuladosSinContrapartida };
