// Solo lectura: lista las facturas sin cobro registrado que dejan de figurar en
// Cuentas por Cobrar por haberse pagado al emitirse. Revisarlo antes de
// publicar: si alguna era fiada y se registró como contado, aparece aquí.
// Recorre la base principal y la de cada empresa registrada en la maestra.
// Uso (en el servidor, con sus variables): node scripts/informeCxcContado.js
const prisma = require('../config/prisma');
const { getPrismaMaster } = require('../config/prismaMaster');
const { PrismaClient } = require('@prisma/client');
const { descifrar }    = require('../utils/cifrado');
const { CAMPOS_COBRO, soloPorCobrar } = require('../utils/cuentasPorCobrar');

// Conexión propia: getTenantPrisma aplica cambios de esquema al conectar y
// este informe no debe escribir nada.
function conectar(t) {
  const url = `postgresql://${t.dbUser || 'postgres'}:${encodeURIComponent(descifrar(t.dbPass))}@${t.dbHost || 'localhost'}:${t.dbPort || 5432}/${t.dbName}`;
  return new PrismaClient({ datasources: { db: { url } } });
}

async function informar(db, etiqueta) {
  const empresas = await db.empresas.findMany({ select: { id: true, razonSocial: true } });
  for (const e of empresas) {
    const facturas = await db.facturas.findMany({
      where: { empresaId: e.id, anulada: false, estadoSri: 'AUTORIZADO', cobros: { none: { anulado: false } } },
      select: { id: true, numeroFactura: true, fechaEmision: true, razonSocialComprador: true, importeTotal: true, ...CAMPOS_COBRO },
      orderBy: { fechaEmision: 'asc' },
    });
    const quedan = new Set((await soloPorCobrar(db, e.id, facturas)).map((f) => f.id));
    const salen = facturas.filter((f) => !quedan.has(f.id));
    const total = salen.reduce((s, f) => s + Number(f.importeTotal), 0);
    console.log(`\n[${etiqueta}] ${e.razonSocial} (empresa ${e.id}): ${salen.length} factura(s), $${total.toFixed(2)}; siguen por cobrar: ${quedan.size}`);
    for (const f of salen) {
      console.log([f.numeroFactura, f.fechaEmision.toISOString().slice(0, 10), Number(f.importeTotal).toFixed(2), f.pagos.map((p) => p.uid || p.formaPago).join('+'), f.razonSocialComprador].join(' | '));
    }
  }
}

(async () => {
  const fallidas = [];
  await informar(prisma, 'principal');
  const master = getPrismaMaster();
  if (master) {
    for (const tenant of await master.tenants.findMany({ where: { estado: 'activo' } })) {
      let db;
      try {
        db = conectar(tenant);
        await informar(db, tenant.slug);
      } catch (e) {
        fallidas.push(`${tenant.slug}: ${e.message.split('\n').pop()}`);
      } finally {
        await db?.$disconnect();
      }
    }
  } else {
    console.log('\nSin base maestra configurada: solo se revisó la principal.');
  }
  if (fallidas.length) console.log(`\nNO REVISADAS:\n${fallidas.join('\n')}`);
  process.exit(fallidas.length ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
