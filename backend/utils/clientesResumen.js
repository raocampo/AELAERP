async function obtenerResumenClientes(db, empresaId) {
  if (!Number.isSafeInteger(empresaId) || empresaId < 1) throw new Error('Empresa no válida.');
  const [fila] = await db.$queryRaw`
    SELECT COUNT(*) AS total,
      COUNT(*) FILTER (WHERE activo) AS activos,
      COUNT(*) FILTER (WHERE NULLIF(BTRIM(email), '') IS NOT NULL OR NULLIF(BTRIM(telefono), '') IS NOT NULL) AS "conContacto"
    FROM clientes WHERE "empresaId" = ${empresaId}
  `;
  return Object.fromEntries(['total', 'activos', 'conContacto'].map(campo => {
    const n = Number(fila?.[campo] ?? 0);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error('No se pudo verificar el total de clientes.');
    return [campo, n];
  }));
}
module.exports = { obtenerResumenClientes };
