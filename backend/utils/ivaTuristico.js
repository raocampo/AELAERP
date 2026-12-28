const calendario = require('../data/ivaTuristico.json');

const ACTIVIDADES_TURISTICAS = {
  alojamiento: 'Alojamiento', alimentos_bebidas: 'Alimentos, bebidas y entretenimiento',
  agenciamiento: 'Agenciamiento turístico', transporte: 'Transporte turístico',
  transporte_aereo: 'Transporte turístico aéreo (fecha del vuelo)',
  eventos: 'Organización de eventos, congresos y convenciones',
  convenciones: 'Centros de convenciones, recepciones y banquetes',
  guianza: 'Guianza turística', comunitario: 'Turismo comunitario',
  parques: 'Parques temáticos y atracciones estables', balnearios: 'Balnearios, termas y recreación turística',
};
const errorTurismo = (mensaje) => Object.assign(new Error(mensaje), { status: 400, code: 'IVA_FACTURA_INVALIDO' });
const dia = (fecha) => fecha instanceof Date ? fecha.toISOString().slice(0, 10) : String(fecha || '').slice(0, 10);
function fechaValida(fecha) {
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha) && !Number.isNaN(Date.parse(fecha)) && new Date(fecha).toISOString().slice(0, 10) === fecha;
}
function periodoIvaTuristico(fecha) {
  const valor = dia(fecha);
  return fechaValida(valor) ? calendario.periodos.find((p) => valor >= p.desde && valor <= p.hasta) || null : null;
}

function normalizarActividadTuristica(valor) {
  if (valor == null || valor === '') return null;
  if (!Object.hasOwn(ACTIVIDADES_TURISTICAS, valor)) throw errorTurismo('Seleccione una actividad turística válida o «No aplica».');
  return valor;
}

function normalizarOpcionesIvaTuristico(valor) {
  if (valor == null) return { establecimientos: [] };
  if (!valor || !Array.isArray(valor.establecimientos) || valor.establecimientos.length > 100) {
    throw errorTurismo('IVA turístico: indique las habilitaciones por establecimiento y actividad.');
  }
  const establecimientos = valor.establecimientos.map((e) => {
    const establecimiento = String(e.establecimiento || '').trim();
    const registroTurismo = String(e.registroTurismo || '').trim();
    const luaf = String(e.luaf || '').trim();
    const desde = String(e.desde || '');
    const hasta = String(e.hasta || '');
    const actividades = [...new Set(Array.isArray(e.actividades) ? e.actividades : [])];
    if (!/^\d{3}$/.test(establecimiento) || establecimiento === '000' || !registroTurismo || !luaf ||
        registroTurismo.length > 100 || luaf.length > 100 || !fechaValida(desde) || !fechaValida(hasta) || desde > hasta ||
        !actividades.length || actividades.some((a) => !Object.hasOwn(ACTIVIDADES_TURISTICAS, a))) {
      throw errorTurismo('IVA turístico: cada habilitación necesita establecimiento de 3 dígitos, Registro de Turismo, LUAF, fechas válidas y al menos una actividad.');
    }
    return { establecimiento, registroTurismo, luaf, desde, hasta, actividades };
  });
  return { establecimientos };
}

function tarifaProductoTuristico(producto, fecha, opciones, establecimiento) {
  const base = Number(producto.tarifaIva || 0);
  const actividad = producto.actividadTuristica;
  const servicio = dia(fecha);
  if (base !== 15 || !actividad || actividad === 'transporte_aereo' || !periodoIvaTuristico(servicio)) return base;
  return opciones?.establecimientos?.some((e) => e.establecimiento === establecimiento && servicio >= e.desde && servicio <= e.hasta && e.actividades.includes(actividad)) ? 8 : base;
}

// La petición nunca decide qué producto es turístico ni qué establecimiento
// está habilitado: se contrastan ambos con el catálogo y la configuración del tenant.
async function validarContextoIvaTuristico(db, empresaId, detalles, fechaEmision, establecimiento) {
  const lineas = detalles.filter((d) => Number(d.ivaPorcentaje) === 8);
  if (!lineas.length) return detalles;
  const [config, productos] = await Promise.all([
    db.configuracion_sistema.findUnique({ where: { empresaId }, select: { ivaTuristicoOpciones: true } }),
    db.productos_servicios.findMany({
      where: { empresaId, codigoPrincipal: { in: [...new Set(lineas.map((d) => String(d.codigoPrincipal || '').trim()))] }, activo: true },
      select: { codigoPrincipal: true, actividadTuristica: true, tarifaIva: true },
    }),
  ]);
  const opciones = normalizarOpcionesIvaTuristico(config?.ivaTuristicoOpciones);
  return detalles.map((d) => {
    if (Number(d.ivaPorcentaje) !== 8) return d;
    const producto = productos.find((p) => p.codigoPrincipal === String(d.codigoPrincipal || '').trim());
    const actividad = producto?.actividadTuristica;
    if (!Object.hasOwn(ACTIVIDADES_TURISTICAS, actividad) || Number(producto?.tarifaIva) !== 15) {
      throw errorTurismo(`${d.codigoPrincipal || d.descripcion}: el 8% requiere un servicio turístico identificado en el catálogo, con tarifa habitual del 15%.`);
    }
    const fecha = actividad === 'transporte_aereo' ? dia(d.fechaServicioTuristico) : dia(fechaEmision);
    const periodo = periodoIvaTuristico(fecha);
    if (!periodo) throw errorTurismo(`${d.codigoPrincipal}: no existe una reducción de IVA turístico verificada para ${fecha || 'la fecha del servicio'}.`);
    if (actividad !== 'transporte_aereo' && d.fechaServicioTuristico && dia(d.fechaServicioTuristico) !== fecha) {
      throw errorTurismo('El servicio turístico y el comprobante deben corresponder a la fecha del decreto; la excepción de fecha solo se aplica a boletos aéreos.');
    }
    const habilitacion = opciones.establecimientos.find((e) => e.establecimiento === establecimiento &&
      fecha >= e.desde && fecha <= e.hasta && e.actividades.includes(actividad));
    if (!habilitacion) throw errorTurismo(`${d.codigoPrincipal}: falta Registro de Turismo y LUAF vigentes para esta actividad en el establecimiento ${establecimiento}.`);
    return { ...d, ivaTuristico: { decreto: periodo.decreto, fuente: periodo.fuente, fechaServicio: fecha,
      establecimiento, actividad, registroTurismo: habilitacion.registroTurismo, luaf: habilitacion.luaf } };
  });
}

module.exports = { ACTIVIDADES_TURISTICAS, calendario, periodoIvaTuristico, normalizarOpcionesIvaTuristico, normalizarActividadTuristica, validarContextoIvaTuristico, tarifaProductoTuristico };
