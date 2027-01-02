// Resumen de cartera. Vencido y por vencer se miden contra el vencimiento del
// crédito; lo que no tiene plazo se muestra aparte, sin suponer una fecha.
const r2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
const dias = (desde, hasta) => Math.round((Date.parse(hasta) - Date.parse(desde)) / 86400000);

/** facturas: [{ saldo, vence ('AAAA-MM-DD' o null), cliente, identificacion }] */
function resumirCartera(facturas, hoy) {
  const vencido = { d1_30: 0, d31_60: 0, d61_90: 0, d91_mas: 0 };
  const porVencer = { semana: 0, despues: 0 };
  let sinPlazo = 0;
  let total = 0;
  const clientes = new Map();
  for (const f of facturas) {
    const saldo = r2(f.saldo);
    if (saldo <= 0) continue;
    total += saldo;
    const clave = f.identificacion || f.cliente;
    const c = clientes.get(clave) || { cliente: f.cliente, identificacion: f.identificacion, total: 0, vencido: 0, facturas: 0 };
    c.total += saldo;
    c.facturas += 1;
    if (!f.vence) sinPlazo += saldo;
    else {
      const atraso = dias(f.vence, hoy);
      if (atraso > 0) {
        c.vencido += saldo;
        vencido[atraso <= 30 ? 'd1_30' : atraso <= 60 ? 'd31_60' : atraso <= 90 ? 'd61_90' : 'd91_mas'] += saldo;
      } else porVencer[atraso >= -7 ? 'semana' : 'despues'] += saldo;
    }
    clientes.set(clave, c);
  }
  const redondear = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)]));
  const suma = (o) => r2(Object.values(o).reduce((s, v) => s + v, 0));
  return {
    total: r2(total),
    vencido: suma(vencido),
    porVencer: suma(porVencer),
    sinPlazo: r2(sinPlazo),
    tramos: { vencido: redondear(vencido), porVencer: redondear(porVencer) },
    // Primero quien más debe vencido.
    clientes: [...clientes.values()].map((c) => ({ ...c, total: r2(c.total), vencido: r2(c.vencido) }))
      .sort((a, b) => b.vencido - a.vencido || b.total - a.total).slice(0, 10),
  };
}

module.exports = { resumirCartera };
