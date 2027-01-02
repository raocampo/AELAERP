// Referencias a registros desde el cuerpo de una petición: pertenencia a la
// empresa activa.
//
// Dos usos:
//   • exigirPropio(): en rutas concretas, responde «no encontrado».
//   • revisarReferencias(): comprobación común (middleware/auth.js). Por defecto
//     solo avisa; con REFERENCIAS_EMPRESA=bloqueo rechaza y con =off no actúa.
//
// Solo cuenta como ajeno un registro que EXISTE y es de otra empresa: un id que
// no existe, o una base con una sola empresa, no cambian de comportamiento.
const MAX_AVISOS = 200;
const MAX_PROFUNDIDAD = 4;
const MAX_IDS = 1000;
const METODOS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Campo del cuerpo → modelo. Los usuarios (usuarioId, vendedorId, tecnicoId) no
// entran: una persona puede trabajar en varias empresas.
const CAMPOS = {
  clienteId: 'clientes', clienteIds: 'clientes',
  proveedorId: 'proveedores',
  productoId: 'productos_servicios', productoIds: 'productos_servicios',
  productoDestinoId: 'productos_servicios', productoAsignadoId: 'productos_servicios',
  facturaId: 'facturas', notaVentaId: 'notas_venta',
  compraId: 'facturas_compra', compraIds: 'facturas_compra', facturaCompraId: 'facturas_compra',
  cobroId: 'cobros_cliente',
  bancoId: 'bancos', chequeId: 'cheques', cajaChicaId: 'cajas_chicas',
  cuentaId: 'plan_cuentas', cuentaContableId: 'plan_cuentas', cuentaContrapartidaId: 'plan_cuentas',
  cuentaGastoId: 'plan_cuentas', cuentaActivoId: 'plan_cuentas', cuentaDepAcumuladaId: 'plan_cuentas',
  cuentaDeterioroAcumId: 'plan_cuentas', cuentaGastoDepId: 'plan_cuentas',
  cuentaGastoDeterioroId: 'plan_cuentas', cuentaSuperavitRevalId: 'plan_cuentas',
  centroCostoId: 'centros_costo', tipoGastoCajaChicaId: 'tipo_gasto_caja_chica',
  departamentoId: 'departamentos', cargoId: 'cargos', empleadoId: 'empleados', nominaId: 'nominas',
  categoriaId: 'activos_fijos_categorias', activoFijoId: 'activos_fijos',
  sucursalId: 'sucursales', desdeSucursalId: 'sucursales', haciaSucursalId: 'sucursales',
  puntoEmisionId: 'puntos_emision', cajaFisicaId: 'cajas', cajaDiariaId: 'cajas_diarias',
  listaPrecioId: 'listas_precios', listaId: 'listas_precios',
  equipoId: 'equipos', equipoTipoId: 'equipos_tipos', tradeInId: 'equipos_tradein',
  ordenId: 'ordenes_servicio', ordenCompraId: 'ordenes_compra',
  mesaId: 'restaurante_mesas', transportistaId: 'transportistas', faltanteId: 'faltantes_caja',
  bajaId: 'bajas_inventario',
};

const avisos = new Map(); // ruta + campo + tenant + empresa → aviso agrupado

const modo = () => {
  const valor = String(process.env.REFERENCIAS_EMPRESA || '').trim().toLowerCase();
  return ['bloqueo', 'off'].includes(valor) ? valor : 'aviso';
};

const aEntero = (v) => {
  const n = typeof v === 'number' ? v : (typeof v === 'string' && /^\d{1,10}$/.test(v.trim()) ? Number(v) : NaN);
  return Number.isInteger(n) && n > 0 && n <= 2147483647 ? n : null;
};

// Ids que trae el cuerpo, agrupados por campo.
function recolectar(cuerpo) {
  const porCampo = new Map();
  let total = 0;
  const visitar = (valor, nivel) => {
    if (!valor || typeof valor !== 'object' || nivel > MAX_PROFUNDIDAD || Buffer.isBuffer(valor)) return;
    for (const [clave, hijo] of Object.entries(valor)) {
      if (Object.hasOwn(CAMPOS, clave)) {
        for (const v of Array.isArray(hijo) ? hijo : [hijo]) {
          const id = aEntero(v);
          if (!id || total >= MAX_IDS) continue;
          if (!porCampo.has(clave)) porCampo.set(clave, new Set());
          porCampo.get(clave).add(id);
          total += 1;
        }
      }
      if (hijo && typeof hijo === 'object') visitar(hijo, nivel + 1);
    }
  };
  visitar(cuerpo, 0);
  return porCampo;
}

async function buscarAjenas(db, cuerpo, empresaId) {
  const ajenas = [];
  for (const [campo, ids] of recolectar(cuerpo)) {
    const filas = await db[CAMPOS[campo]].findMany({
      where: { id: { in: [...ids] }, empresaId: { not: empresaId } },
      select: { id: true },
    });
    if (filas.length) ajenas.push({ campo, ids: filas.map((f) => f.id) });
  }
  return ajenas;
}

// Solo identificadores internos: ningún nombre, documento ni contenido.
function registrarAviso({ metodo, ruta, tenant, empresaId, usuarioId, campo, ids, bloqueado }) {
  const firma = `${metodo} ${ruta} ${campo} ${tenant || '-'} ${empresaId}`;
  const fecha = new Date().toISOString();
  const previo = avisos.get(firma);
  avisos.delete(firma);
  avisos.set(firma, {
    metodo, ruta, campo, tenant: tenant || null, empresaId, usuarioId: usuarioId || null,
    ids: ids.slice(0, 10), bloqueado, veces: (previo?.veces || 0) + 1, primera: previo?.primera || fecha, ultima: fecha,
  });
  if (avisos.size > MAX_AVISOS) avisos.delete(avisos.keys().next().value);
  console.warn(`[referencias] ${bloqueado ? 'bloqueada' : 'aviso'} ${metodo} ${ruta} campo=${campo} ids=${ids.slice(0, 10).join(',')} tenant=${tenant || '-'} empresa=${empresaId} usuario=${usuarioId || '-'}`);
}

const resumen = () => [...avisos.values()].reverse();

const NO_ENCONTRADO = 'No encontrado';

// true: la petición sigue. false: ya se respondió. Nunca lanza.
async function revisarReferencias(req, res, db) {
  const actual = modo();
  if (actual === 'off' || req._referenciasRevisadas || !METODOS.has(req.method) || !req.empresa?.id) return true;
  req._referenciasRevisadas = true;
  try {
    const ajenas = await buscarAjenas(db, req.body, req.empresa.id);
    if (!ajenas.length) return true;
    const ruta = require('./monitorErrores').normalizarRuta(req.originalUrl);
    for (const { campo, ids } of ajenas) {
      registrarAviso({ metodo: req.method, ruta, tenant: req.tenant?.slug, empresaId: req.empresa.id, usuarioId: req.usuario?.id, campo, ids, bloqueado: actual === 'bloqueo' });
    }
    if (actual !== 'bloqueo') return true;
    res.status(404).json({ success: false, ok: false, mensaje: NO_ENCONTRADO, error: NO_ENCONTRADO });
    return false;
  } catch (error) {
    console.warn(`[referencias] no se pudo comprobar: ${error.code || error.name}`);
    return true;
  }
}

// Para rutas concretas: lanza 404 si el registro es de otra empresa.
async function exigirPropio(db, modelo, valor, empresaId, mensaje = NO_ENCONTRADO) {
  const id = aEntero(valor);
  if (!id) return;
  const ajeno = await db[modelo].findFirst({ where: { id, empresaId: { not: empresaId } }, select: { id: true } });
  if (ajeno) throw Object.assign(new Error(mensaje), { status: 404 });
}

module.exports = { revisarReferencias, exigirPropio, resumen, CAMPOS, _interno: { recolectar, modo, reiniciar: () => avisos.clear() } };
