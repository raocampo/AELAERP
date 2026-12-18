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

const OPCIONES_DEFAULT = Object.freeze({
  tallerHabilitado: true,
  garantiasHabilitado: true,
  pedirClaveDesbloqueo: true,
  garantiaServicioDias: 30,
  diasAbandono: 90,
  terminosRecepcion: TERMINOS_RECEPCION_DEFAULT,
  textoGarantiaFactura: TEXTO_GARANTIA_FACTURA_DEFAULT,
  // WhatsApp de la empresa (solo dígitos): aparece en el comprobante del
  // taller y en los avisos al cliente.
  whatsappEmpresa: '',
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
    pedirClaveDesbloqueo: booleano(o.pedirClaveDesbloqueo, d.pedirClaveDesbloqueo),
    garantiaServicioDias: entero(o.garantiaServicioDias, d.garantiaServicioDias, 0, 730),
    diasAbandono: entero(o.diasAbandono, d.diasAbandono, 1, 3650),
    terminosRecepcion: terminos,
    textoGarantiaFactura: typeof o.textoGarantiaFactura === 'string' && o.textoGarantiaFactura.trim()
      ? o.textoGarantiaFactura.trim().slice(0, 300)
      : d.textoGarantiaFactura,
    whatsappEmpresa: String(o.whatsappEmpresa ?? '').replace(/\D/g, '').slice(0, 15),
  };
}

module.exports = {
  OPCIONES_DEFAULT,
  TERMINOS_RECEPCION_DEFAULT,
  TEXTO_GARANTIA_FACTURA_DEFAULT,
  normalizarOpcionesEquipos,
};
