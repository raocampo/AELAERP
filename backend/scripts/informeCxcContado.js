// Solo lectura: lista las facturas sin cobro registrado que dejan de figurar en
// Cuentas por Cobrar por haberse pagado al emitirse. Revisarlo antes de
// publicar: si alguna era fiada y se registró como contado, aparece aquí.
// Uso: DATABASE_URL=... node scripts/informeCxcContado.js [empresaId]
const prisma = require('../config/prisma');
const { CAMPOS_COBRO, soloPorCobrar } = require('../utils/cuentasPorCobrar');

(async () => {
  const empresas = await prisma.empresas.findMany({
    where: process.argv[2] ? { id: Number(process.argv[2]) } : {},
    select: { id: true, razonSocial: true },
  });
  for (const e of empresas) {
    const facturas = await prisma.facturas.findMany({
      where: { empresaId: e.id, anulada: false, estadoSri: 'AUTORIZADO', cobros: { none: { anulado: false } } },
      select: { id: true, numeroFactura: true, fechaEmision: true, razonSocialComprador: true, importeTotal: true, ...CAMPOS_COBRO },
      orderBy: { fechaEmision: 'asc' },
    });
    const quedan = new Set((await soloPorCobrar(prisma, e.id, facturas)).map((f) => f.id));
    const salen = facturas.filter((f) => !quedan.has(f.id));
    const total = salen.reduce((s, f) => s + Number(f.importeTotal), 0);
    console.log(`\n${e.razonSocial} (empresa ${e.id}): ${salen.length} factura(s), $${total.toFixed(2)}; siguen por cobrar: ${quedan.size}`);
    for (const f of salen) {
      console.log([f.numeroFactura, f.fechaEmision.toISOString().slice(0, 10), Number(f.importeTotal).toFixed(2), f.pagos.map((p) => p.uid || p.formaPago).join('+'), f.razonSocialComprador].join(' | '));
    }
  }
  await prisma.$disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
