const { rangoCivil } = require('./operacionDiaria');
const { superaTope } = require('./consumidorFinal');
const PENDIENTES = ['PENDIENTE_FIRMA', 'FIRMADO_PENDIENTE_ENVIO', 'LISTO_ENVIAR', 'ENVIADO', 'ERROR'];
const TIPOS = [
  { modelo: 'facturas', tipo: 'Factura', numero: 'numeroFactura', enlace: '/facturas', generar: 'generarXMLFactura' },
  { modelo: 'notas_credito', tipo: 'Nota de crédito', numero: 'numeroNC', enlace: '/facturas', generar: 'generarXMLNotaCredito' },
  { modelo: 'notas_debito', tipo: 'Nota de débito', numero: 'numero', enlace: '/notas-debito', generar: 'generarXMLNotaDebito' },
  { modelo: 'retenciones', tipo: 'Retención', numero: 'numeroRetencion', enlace: '/retenciones', generar: 'generarXMLRetencion' },
  { modelo: 'liquidaciones_compra', tipo: 'Liquidación de compra', numero: 'numeroLiquidacion', enlace: '/liquidaciones', generar: 'generarXMLLiquidacionCompra' },
  { modelo: 'guias_remision', tipo: 'Guía de remisión', enlace: '/guias-remision', fecha: 'fechaIniTransporte', estado: 'estadoSRI' },
];
const superaTolerancia = (a, b) => Number.isFinite(Number(a)) && Number.isFinite(Number(b)) && Math.abs(Math.round(Number(a) * 100) - Math.round(Number(b) * 100)) > 2;
function esImportado(doc) { return doc.estadoSri === 'HISTORICO' || /IMPORT|HISTOR/i.test(doc.origenRegistro || ''); }
function analizarDocumentos(grupos, { ahora = new Date(), config = {}, secuencias = true, generarTotales } = {}) {
  const hallazgos = [];
  const calcular = generarTotales || ((tipo, doc) => {
    const partes = String(doc[tipo.numero] || '').split('-');
    return require('./sri')[tipo.generar](doc, { ...config, establecimiento: doc.establecimiento || partes[0] || config.establecimiento, puntoEmision: doc.puntoEmision || partes[1] || config.puntoEmision }).totales;
  });
  for (const tipo of TIPOS) {
    const series = new Map();
    for (const doc of grupos[tipo.modelo] || []) {
      const importado = esImportado(doc);
      const numero = doc[tipo.numero] || `${doc.establecimiento}-${doc.puntoEmision}-${doc.secuencial}`;
      const agregar = (codigo, categoria, detalle, accion) => hallazgos.push({ codigo, categoria, tipo: tipo.tipo, modelo: tipo.modelo, id: doc.id, numero, fecha: doc[tipo.fecha || 'fechaEmision'], detalle, accion, enlace: tipo.modelo === 'facturas' ? `/facturas/${doc.id}` : tipo.enlace });
      if (secuencias && !importado && !doc._fueraDePeriodo && /^\d{9}$/.test(doc.secuencial)) {
        const serie = /^\d{3}-\d{3}-\d{9}$/.test(numero) ? numero.slice(0, 7) : `${doc.establecimiento}-${doc.puntoEmision}`;
        const fila = series.get(serie) || []; fila.push({ n: Number(doc.secuencial), doc }); series.set(serie, fila);
      }
      // Las guías participan solo en secuencias; los anulados conservan su número.
      if (!tipo.generar || doc.anulada) continue;
      if (PENDIENTES.includes(doc.estadoSri)) {
        const horas = (new Date(ahora) - new Date(doc.createdAt)) / 3600000;
        agregar(horas >= 12 ? 'ATASCADO' : 'PENDIENTE', 'TECNICO', horas >= 12 ? `Pendiente desde hace ${Math.floor(horas)} horas (${doc.estadoSri}).` : `Pendiente de completar (${doc.estadoSri}).`, 'Revise el comprobante en su módulo antes de reintentar.');
      }
      if (doc.estadoSri === 'RECHAZADO') agregar('RECHAZADO', 'CONTADOR', 'Comprobante rechazado y aún vigente en el sistema.', 'Confirme si fue reemplazado y determine con el contador cómo regularizarlo.');
      if (tipo.modelo === 'facturas' && superaTope(doc.tipoIdentificacionComprador, doc.identificacionComprador, doc.importeTotal)) agregar('CONSUMIDOR_FINAL', 'CONTADOR', 'Comprobante existente que supera el límite configurado para consumidor final.', 'Revise con el contador; este control no cambia la identificación ni anula documentos.');
      // Una importación puede contener ICE u otras reglas de la edición origen.
      // No reinterpretar sus importes con el cálculo de emisión actual.
      if (importado) continue;
      try {
        const totales = calcular(tipo, doc);
        for (const campo of ['importeTotal', 'valorTotal', 'totalSinImpuestos', 'totalDescuento', 'totalRetenido']) {
          if (doc[campo] !== undefined && totales[campo] !== undefined && superaTolerancia(doc[campo], totales[campo])) agregar('TOTALES', 'TECNICO', `${campo}: guardado ${Number(doc[campo]).toFixed(2)}, calculado ${Number(totales[campo]).toFixed(2)}.`, 'Revise detalle, descuentos e impuestos; el control no modifica el documento.');
        }
        if (totales.totalIva !== undefined && superaTolerancia(doc.totalIva, totales.totalIva)) agregar('IVA', 'CONTADOR', `IVA guardado ${Number(doc.totalIva).toFixed(2)}, calculado ${Number(totales.totalIva).toFixed(2)}.`, 'Revise bases, tarifa y redondeos con el contador.');
      } catch (error) {
        if (error.code === 'IVA_FACTURA_INVALIDO') agregar('IVA_TARIFA', 'CONTADOR', 'La tarifa no está validada por las reglas y el calendario configurados.', 'Confirme fecha del servicio y normativa con el contador; no se ha cambiado la tarifa.');
        else agregar('DATOS_CALCULO', 'TECNICO', 'Los datos del comprobante no permiten verificar los totales.', 'Revise los datos originales; no se ha recalculado ni guardado ningún valor.');
      }
      if (Array.isArray(doc.pagos) && doc.pagos.length && doc.importeTotal !== undefined) {
        const suma = doc.pagos.reduce((total, p) => total + Number(p.total), 0);
        if (!Number.isFinite(suma) || superaTolerancia(suma, doc.importeTotal)) agregar('PAGOS', 'TECNICO', 'La suma de formas de pago no coincide con el total.', 'Revise las formas de pago del comprobante.');
      }
    }
    for (const [serie, filas] of series) {
      const ordenadas = [...new Map(filas.map(f => [f.n, f])).values()].sort((a, b) => a.n - b.n);
      for (let i = 1; i < ordenadas.length; i++) {
        const anterior = ordenadas[i - 1], actual = ordenadas[i];
        if (actual.n <= anterior.n + 1) continue;
        hallazgos.push({ codigo: 'SECUENCIA', categoria: 'CONTADOR', tipo: tipo.tipo, modelo: tipo.modelo, id: actual.doc.id, numero: serie, fecha: actual.doc[tipo.fecha || 'fechaEmision'], detalle: `No constan los secuenciales ${anterior.n + 1} a ${actual.n - 1} entre los documentos consultados.`, accion: 'Hallazgo informativo: confirme numeración y documentos externos antes de concluir que faltan comprobantes.', enlace: tipo.enlace });
      }
    }
  }
  return hallazgos;
}
async function consultarControl(db, empresaId, consulta = {}, { soloPendientes = false, ahora = new Date() } = {}) {
  const rango = rangoCivil(consulta, { mesActual: true });
  const grupos = {};
  for (const tipo of TIPOS) {
    const estado = tipo.estado || 'estadoSri';
    const pendientes = { [estado]: { in: [...PENDIENTES, 'RECHAZADO'] }, anulada: false };
    grupos[tipo.modelo] = await db[tipo.modelo].findMany({
      where: { empresaId, ...(soloPendientes ? pendientes : { OR: [{ [tipo.fecha || 'fechaEmision']: rango }, ...(tipo.generar ? [pendientes] : [])] }) },
      // No cargar XML ni correos ni datos adjuntos; el cálculo usa los campos fiscales.
      select: Object.fromEntries(require('@prisma/client').Prisma.dmmf.datamodel.models.find(m => m.name === tipo.modelo).fields
        .filter(f => f.kind !== 'object' && !/xml|pdfUrl|correo|email|telefono|direccion|infoAdicional|observaciones|mensajesSri/i.test(f.name))
        .map(f => [f.name, true])),
    });
    for (const doc of grupos[tipo.modelo]) {
      const fecha = new Date(doc[tipo.fecha || 'fechaEmision']);
      doc._fueraDePeriodo = fecha < rango.gte || fecha >= rango.lt;
    }
  }
  const config = await db.configuracion_sri.findFirst({ where: { empresaId, activo: true }, select: { ruc: true, razonSocial: true, dirMatriz: true, ambiente: true, establecimiento: true, puntoEmision: true } });
  const hallazgos = analizarDocumentos(grupos, { config: config || {}, ahora, secuencias: !soloPendientes });
  return { hallazgos, tecnicos: hallazgos.filter(h => h.categoria === 'TECNICO').length, contador: hallazgos.filter(h => h.categoria === 'CONTADOR').length, desde: rango.gte, hasta: rango.lt, incluyePendientesAnteriores: true };
}
async function avisarControl(db, empresaId) {
  const resultado = await consultarControl(db, empresaId, {}, { soloPendientes: true });
  let creadas = 0;
  for (const h of resultado.hallazgos.filter(h => ['ATASCADO', 'RECHAZADO'].includes(h.codigo))) {
    creadas += await require('./notificaciones').notificarPorPermiso(db, { empresaId, permisos: ['tributario.reportes', 'sri.configurar'], tipo: 'CONTROL_TRIBUTARIO', titulo: `${h.tipo}: ${h.codigo === 'ATASCADO' ? 'pendiente por más de 12 horas' : 'rechazado'}`, mensaje: `${h.numero}. ${h.detalle}`, enlace: h.enlace, clave: `control:${empresaId}:${h.modelo}:${h.id}:${h.codigo}`, correo: false });
  }
  return creadas;
}
module.exports = { PENDIENTES, TIPOS, superaTolerancia, esImportado, analizarDocumentos, consultarControl, avisarControl };
