// Árbol de cuentas a partir de una lista plana ordenada por código, donde cada
// fila trae su `nivel`. Devuelve solo las filas que deben verse y marca cuáles
// tienen subcuentas y si están abiertas.
export function filasVisibles(filas, estaAbierta) {
  const visibles = [];
  let cerradoEn = Infinity;
  (filas || []).forEach((fila, i) => {
    const nivel = Number(fila.nivel) || 1;
    if (nivel > cerradoEn) return;
    const tieneHijos = (Number(filas[i + 1]?.nivel) || 1) > nivel;
    const abierta = tieneHijos && estaAbierta(fila.codigo);
    cerradoEn = tieneHijos && !abierta ? nivel : Infinity;
    visibles.push({ ...fila, tieneHijos, abierta });
  });
  return visibles;
}
