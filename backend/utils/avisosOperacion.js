const prisma = require('../config/prisma');
const { getPrismaMaster } = require('../config/prismaMaster');
const { getTenantPrisma } = require('../config/prismaTenant');
const { enMantenimiento } = require('./mantenimiento');
const { diaCalendarioEC } = require('./fechas');
const { permiteOperacionDiaria } = require('./operacionDiaria');
const { capacidadesModulos } = require('./configuracionSistema');
const { avisarStock } = require('./stockMinimo');
const { avisarControl } = require('./controlTributario');
const { estadoAcceso } = require('./accesoSuscripcion');
const dias = new WeakMap();
let activo = false, intervalo;
async function revisarBase(db, ahora = new Date(), tenant = null) {
  const dia = diaCalendarioEC(ahora);
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Guayaquil', hour: '2-digit', hourCycle: 'h23' }).format(ahora));
  const revisarStockHoy = hora >= 7 && dias.get(db) !== dia;
  const empresas = await db.empresas.findMany({ where: { activo: true } });
  for (const empresa of empresas) {
    if (!permiteOperacionDiaria(empresa) || !licenciaOperable(tenant || empresa, ahora)) continue;
    const config = await db.configuracion_sistema.findUnique({ where: { empresaId: empresa.id } });
    const capacidades = capacidadesModulos(empresa);
    if (capacidades.tributarioHabilitado && config?.tributarioHabilitado) await avisarControl(db, empresa.id);
    if (revisarStockHoy && capacidades.inventarioHabilitado && config?.inventarioHabilitado) await avisarStock(db, empresa.id, { correo: process.env.AVISOS_STOCK_CORREO === 'on' });
  }
  if (revisarStockHoy) dias.set(db, dia);
}
function licenciaOperable(licencia, ahora = new Date()) {
  const hasta = licencia.esTrial ? licencia.trialExpiresAt : licencia.fechaVencimiento;
  if (licencia.esTrial && !hasta) return false;
  if (hasta && !Number.isFinite(new Date(hasta).getTime())) return false;
  return estadoAcceso(licencia.estado ? licencia : null, licencia, ahora).modo === 'normal';
}
async function ejecutarAvisosOperacion() {
  if (activo || enMantenimiento() || process.env.DESACTIVAR_AVISOS_OPERACION === '1') return;
  activo = true;
  try {
    await revisarBase(prisma._globalClient);
    const master = getPrismaMaster();
    if (master) for (const tenant of await master.tenants.findMany({ where: { estado: 'activo' } })) {
      if (!licenciaOperable(tenant)) continue;
      try { const db = await getTenantPrisma(tenant); await prisma.runWithClient(db, () => revisarBase(db, new Date(), tenant)); }
      catch (error) { console.error('[AvisosOperacion] No se pudo revisar una empresa:', error.message); }
    }
  } catch (error) { console.error('[AvisosOperacion]', error.message); }
  finally { activo = false; }
}
function iniciarAvisosOperacion() {
  if (intervalo || process.env.NODE_ENV === 'test' || process.env.DESACTIVAR_AVISOS_OPERACION === '1' || enMantenimiento()) return;
  const primera = setTimeout(ejecutarAvisosOperacion, 120000); primera.unref();
  intervalo = setInterval(ejecutarAvisosOperacion, 3600000); intervalo.unref();
}
module.exports = { revisarBase, ejecutarAvisosOperacion, iniciarAvisosOperacion, licenciaOperable };
