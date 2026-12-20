// ====================================
// utils/equiposOpciones.js — AELA
// Opciones del módulo Equipos y Servicio Técnico guardadas en
// configuracion_sistema.equiposOpciones (JSON). Archivo aparte, sin
// dependencias, porque lo usa utils/configuracionSistema.js.
// ====================================

const TERMINOS_RECEPCION_DEFAULT = [
  'El cliente declara que el equipo es de su propiedad o de procedencia lícita.',
  'El taller no se responsabiliza por la información guardada en el equipo; se recomienda respaldarla antes de entregarlo.',
  'El presupuesto se informa antes de reparar y solo se trabaja con la aprobación del cliente.',
  'Los equipos no retirados en el plazo indicado después del aviso de "listo" podrán considerarse abandonados según la ley.',
].join('\n');

// Texto del campo "Garantia" en la Información Adicional de la factura
// (máx. 300 caracteres, Ficha Técnica 9.11). LODC Art. 11: la garantía debe
// decir quién la otorga, qué cubre, condiciones y dónde se hace efectiva.
// {empresa} y {direccion} se reemplazan al emitir.
const TEXTO_GARANTIA_FACTURA_DEFAULT = 'Otorgada por {empresa} por defectos de fábrica, en el plazo indicado en cada equipo. No cubre golpes, humedad, pantalla rota, manipulación de terceros ni daños eléctricos. Válida en {direccion} con esta factura.';

// Declaración de procedencia lícita que firma quien entrega un equipo en
// trade-in (fase 4). Se guarda copiada en cada trade-in y sale en el acta.
const TEXTO_DECLARACION_TRADEIN_DEFAULT = 'Declaro que el equipo descrito es de mi propiedad, que lo adquirí de forma lícita, que no está reportado como robado, perdido ni bloqueado, y que lo entrego libre de deudas y de cuentas de usuario. Autorizo a la empresa a verificar su procedencia y asumo la responsabilidad civil y penal si esta declaración no fuera verdadera.';

const OPCIONES_DEFAULT = Object.freeze({
  tallerHabilitado: true,
  garantiasHabilitado: true,
  tradeInHabilitado: true,
  textoDeclaracionTradeIn: TEXTO_DECLARACION_TRADEIN_DEFAULT,
  pedirClaveDesbloqueo: true,
  garantiaServicioDias: 30,
  diasAbandono: 90,
  // 2026-12-20: además de la campana, correo a bodega cuando hay que pedir
  // un repuesto de una orden de servicio.
  avisosCorreoBodega: true,
  // 2026-12-20: avisos automáticos al cliente (push en su celular y correo)
  // cuando la orden pasa a presupuesto, espera de repuesto, listo o no reparado.
  avisosClienteAutomaticos: true,
  terminosRecepcion: TERMINOS_RECEPCION_DEFAULT,
  textoGarantiaFactura: TEXTO_GARANTIA_FACTURA_DEFAULT,
  // WhatsApp de la empresa (solo dígitos): aparece en el comprobante del
  // taller y en los avisos al cliente.
  whatsappEmpresa: '',
  // Fase 5: página pública con el estado de la orden (QR en la orden impresa).
  consultaPublicaHabilitada: true,
  // Fase 5: al entregar una orden de MANTENIMIENTO se agenda el siguiente
  // dentro de N meses (0 = no agendar).
  mesesMantenimientoPreventivo: 6,
  // 2026-12-19: 'A4_MEDIA' = las dos copias en una hoja A4 (media hoja cada
  // una, tamaño A5); 'A5' = cada copia en su propia hoja A5 horizontal;
  // 2026-12-20: 'A5_DOBLE' = las dos copias en una sola hoja A5 vertical.
  formatoOrdenImpresa: 'A4_MEDIA',
});

function entero(valor, fallback, min, max) {
  const n = parseInt(valor, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function booleano(valor, fallback) {
  if (valor === undefined || valor === null) return fallback;
  return Boolean(valor);
}

// Acepta objeto, texto JSON o nada; siempre devuelve un objeto completo.
function normalizarOpcionesEquipos(valor) {
  let o = valor;
  if (typeof o === 'string') {
    try { o = JSON.parse(o); } catch { o = null; }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) o = {};
  const d = OPCIONES_DEFAULT;
  const terminos = typeof o.terminosRecepcion === 'string' ? o.terminosRecepcion.slice(0, 3000) : d.terminosRecepcion;
  return {
    tallerHabilitado: booleano(o.tallerHabilitado, d.tallerHabilitado),
    garantiasHabilitado: booleano(o.garantiasHabilitado, d.garantiasHabilitado),
    tradeInHabilitado: booleano(o.tradeInHabilitado, d.tradeInHabilitado),
    textoDeclaracionTradeIn: typeof o.textoDeclaracionTradeIn === 'string' && o.textoDeclaracionTradeIn.trim()
      ? o.textoDeclaracionTradeIn.trim().slice(0, 1500)
      : d.textoDeclaracionTradeIn,
    pedirClaveDesbloqueo: booleano(o.pedirClaveDesbloqueo, d.pedirClaveDesbloqueo),
    garantiaServicioDias: entero(o.garantiaServicioDias, d.garantiaServicioDias, 0, 730),
    diasAbandono: entero(o.diasAbandono, d.diasAbandono, 1, 3650),
    avisosCorreoBodega: booleano(o.avisosCorreoBodega, d.avisosCorreoBodega),
    avisosClienteAutomaticos: booleano(o.avisosClienteAutomaticos, d.avisosClienteAutomaticos),
    terminosRecepcion: terminos,
    textoGarantiaFactura: typeof o.textoGarantiaFactura === 'string' && o.textoGarantiaFactura.trim()
      ? o.textoGarantiaFactura.trim().slice(0, 300)
      : d.textoGarantiaFactura,
    whatsappEmpresa: String(o.whatsappEmpresa ?? '').replace(/\D/g, '').slice(0, 15),
    consultaPublicaHabilitada: booleano(o.consultaPublicaHabilitada, d.consultaPublicaHabilitada),
    mesesMantenimientoPreventivo: entero(o.mesesMantenimientoPreventivo, d.mesesMantenimientoPreventivo, 0, 60),
    formatoOrdenImpresa: ['A4_MEDIA', 'A5', 'A5_DOBLE'].includes(o.formatoOrdenImpresa) ? o.formatoOrdenImpresa : d.formatoOrdenImpresa,
  };
}

module.exports = {
  OPCIONES_DEFAULT,
  TERMINOS_RECEPCION_DEFAULT,
  TEXTO_GARANTIA_FACTURA_DEFAULT,
  TEXTO_DECLARACION_TRADEIN_DEFAULT,
  normalizarOpcionesEquipos,
};
