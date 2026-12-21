const { obtenerConfiguracionSistemaOperativa } = require('../utils/configuracionSistema');

const MENSAJES = {
  facturacionHabilitada: 'El módulo de facturación está deshabilitado en la configuración del sistema',
  comprasHabilitadas: 'El módulo de compras está deshabilitado en la configuración del sistema',
  contabilidadHabilitada: 'El módulo de contabilidad está deshabilitado en la configuración del sistema',
  retencionesHabilitadas: 'El módulo de retenciones está deshabilitado en la configuración del sistema',
  liquidacionesHabilitadas: 'El módulo de liquidaciones está deshabilitado en la configuración del sistema',
  atsHabilitado: 'El módulo de ATS está deshabilitado en la configuración del sistema',
  buzonSriHabilitado: 'El módulo de Buzón SRI está deshabilitado en la configuración del sistema',
  tributarioHabilitado: 'El módulo Tributario está deshabilitado en la configuración del sistema',
  bancosHabilitado: 'El módulo de Bancos está deshabilitado en la configuración del sistema',
  restauranteHabilitado: 'El módulo de Mesas y Comandas está deshabilitado en la configuración del sistema',
  equiposHabilitado: 'El módulo de Equipos y Servicio Técnico está deshabilitado en la configuración del sistema',
  vendedorHabilitado: 'El módulo de Agente Vendedor no está disponible en tu plan actual',
};

const requiereModulo = (campo, mensajePersonalizado = null) => async (req, res, next) => {
  try {
    const empresaId = req.empresa?.id || 1;
    const config = await obtenerConfiguracionSistemaOperativa(empresaId);
    if (!config?.[campo]) {
      return res.status(403).json({
        success: false,
        mensaje: mensajePersonalizado || MENSAJES[campo] || 'El módulo solicitado está deshabilitado',
      });
    }
    req.configuracionSistema = config;
    next();
  } catch (error) {
    console.error(`requiereModulo(${campo}):`, error);
    res.status(500).json({
      success: false,
      mensaje: 'No se pudo validar la configuración del sistema',
    });
  }
};

module.exports = {
  requiereModulo,
};
