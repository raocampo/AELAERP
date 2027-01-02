const express = require('express');
const router = express.Router();
const prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { asegurarConfiguracionSistemaEmpresa } = require('../utils/configuracionSistema');
const {
  obtenerOCrearCajaDelDia,
  registrarMovimientoCaja,
  obtenerCajaConResumen,
  obtenerCajaDiariaPorId,
  tableroCajasDelDia,
} = require('../utils/caja');
const { leerCajaId } = require('../utils/contextoCaja');
const { exigirOperacionDiaria, permiteOperacionDiaria } = require('../utils/operacionDiaria');
const cierreArqueo = require('../utils/cierreArqueo');

// Caja física sobre la que se actúa (Sucursales fase 2): la indicada en el
// body o la query (el tablero puede cerrar otra caja); si no viene,
// undefined = la del navegador (cabecera X-Caja-Id). Sin el módulo de
// sucursales se ignora y se usa la caja general.
function cajaPedida(req) {
  const valor = req.body?.cajaFisicaId ?? req.query?.cajaFisicaId;
  if (valor === undefined || valor === null || valor === '') return undefined;
  return leerCajaId(valor) ?? undefined;
}

router.use(proteger);

const permitirVerCaja = autorizarPermiso('caja.ver');
const permitirGestionarCaja = autorizarPermiso('caja.gestionar');

async function validarCajaHabilitada(req, res, next) {
  try {
    const config = await asegurarConfiguracionSistemaEmpresa(req.empresa.id);
    if (!config?.cajaDiariaHabilitada) {
      return res.status(403).json({
        success: false,
        mensaje: 'La caja diaria está deshabilitada en la configuración del sistema',
      });
    }
    req.configuracionSistema = config;
    next();
  } catch (error) {
    console.error('validarCajaHabilitada:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo validar la caja diaria' });
  }
}

router.get('/resumen', permitirVerCaja, validarCajaHabilitada, async (req, res) => {
  try {
    // No convertir a Date acá — un string "YYYY-MM-DD" ya listo (como el que
    // manda el date picker del frontend) debe llegar tal cual a
    // normalizarFechaOperacion/diaCalendarioEC; envolverlo en new Date()
    // primero lo reinterpreta como medianoche UTC y, al pasar por zona
    // horaria Ecuador más abajo, puede mover el día al anterior.
    const fecha = req.query.fecha || new Date();
    const data = await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha, cajaFisicaId: cajaPedida(req) });
    res.json({ success: true, data });
  } catch (error) {
    console.error('GET /caja/resumen:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar el resumen de caja' });
  }
});

// Tablero del día: todas las cajas (una por caja física con el módulo de
// sucursales) con su estado y totales. No crea cajas.
router.get('/tablero', permitirVerCaja, validarCajaHabilitada, async (req, res) => {
  try {
    const data = await tableroCajasDelDia({ empresaId: req.empresa.id, fecha: req.query.fecha || new Date() });
    res.json({ success: true, data });
  } catch (error) {
    console.error('GET /caja/tablero:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar el tablero de cajas' });
  }
});

router.get('/historial', permitirVerCaja, validarCajaHabilitada, async (req, res) => {
  try {
    const cajaFisicaId = leerCajaId(req.query.cajaFisicaId);
    const items = await prisma.cajas_diarias.findMany({
      where: { empresaId: req.empresa.id, ...(cajaFisicaId ? { cajaFisicaId } : {}) },
      include: {
        usuarioApertura: { select: { id: true, nombre: true, username: true } },
        usuarioCierre: { select: { id: true, nombre: true, username: true } },
        cajaFisica: { select: { id: true, nombre: true } },
      },
      orderBy: [{ fechaOperacion: 'desc' }, { id: 'desc' }],
      take: 30,
    });

    res.json({ success: true, data: items });
  } catch (error) {
    console.error('GET /caja/historial:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cargar el historial de caja' });
  }
});

router.post('/apertura', permitirGestionarCaja, validarCajaHabilitada, async (req, res) => {
  try {
    const fecha = req.body?.fecha || new Date();
    const montoApertura = Number(req.body?.montoApertura || 0);
    const observacionesApertura = req.body?.observacionesApertura || null;

    // obtenerOCrearCajaDelDia ya normaliza fecha internamente — pasarla ya
    // normalizada acá (como antes) la haría pasar dos veces por
    // normalizarFechaOperacion, y la segunda pasada reinterpretaría una
    // medianoche UTC ya calculada como si fuera un timestamp real en hora
    // Ecuador, moviendo el día uno hacia atrás.
    const cajaFisicaId = cajaPedida(req);
    const caja = await obtenerOCrearCajaDelDia({
      empresaId: req.empresa.id,
      fecha,
      nombreCaja: req.configuracionSistema.cajaNombre,
      cajaFisicaId,
    });

    if (caja.estado === 'CERRADA') {
      return res.status(400).json({ success: false, mensaje: 'La caja del día ya fue cerrada' });
    }

    if (caja.aperturaRegistrada) {
      // 409: si la apertura se registró sin conexión y se reintenta, la cola
      // (frontend/src/utils/syncQueue.js) la da por hecha en vez de fallida.
      return res.status(409).json({ success: false, mensaje: 'La apertura de caja ya fue registrada para este día' });
    }

    const actualizada = await prisma.cajas_diarias.update({
      where: { id: caja.id },
      data: {
        montoApertura,
        aperturaRegistrada: true,
        observacionesApertura,
        usuarioAperturaId: req.usuario.id,
        openedAt: new Date(),
        estado: 'ABIERTA',
      },
    });

    if (montoApertura > 0) {
      await registrarMovimientoCaja({
        empresaId: req.empresa.id,
        usuarioId: req.usuario.id,
        fecha,
        tipo: 'APERTURA',
        monto: montoApertura,
        descripcion: 'Apertura de caja',
        referencia: `CAJA-${actualizada.id}-APERTURA`,
        cajaFisicaId,
      });
    }

    const data = await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha, cajaFisicaId });
    res.status(201).json({ success: true, data, mensaje: 'Apertura de caja registrada' });
  } catch (error) {
    console.error('POST /caja/apertura:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo registrar la apertura de caja' });
  }
});

router.post('/movimientos', permitirGestionarCaja, validarCajaHabilitada, async (req, res) => {
  try {
    const { tipo, monto, descripcion, categoria, fecha, referencia, idempotencyKey } = req.body || {};
    if (!['INGRESO', 'EGRESO'].includes(tipo)) {
      return res.status(400).json({ success: false, mensaje: 'Tipo de movimiento inválido' });
    }

    const montoNum = Number(monto || 0);
    if (montoNum <= 0) {
      return res.status(400).json({ success: false, mensaje: 'El monto debe ser mayor a 0' });
    }

    // Movimiento registrado sin conexión y reintentado: si ya llegó (se perdió
    // solo la respuesta), devolver el mismo en vez de duplicarlo.
    const clave = idempotencyKey ? String(idempotencyKey).slice(0, 64) : null;
    if (clave) {
      const yaExiste = await prisma.caja_movimientos.findFirst({
        where: { empresaId: req.empresa.id, metadata: { path: ['idempotencyKey'], equals: clave } },
      });
      if (yaExiste) {
        return res.status(200).json({ success: true, data: { movimiento: yaExiste, yaExistia: true }, mensaje: 'El movimiento ya estaba registrado' });
      }
    }

    const cajaFisicaId = cajaPedida(req);
    const dataCaja = await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha: fecha || new Date(), cajaFisicaId });
    if (dataCaja?.caja?.estado === 'CERRADA') {
      return res.status(400).json({ success: false, mensaje: 'La caja del día se encuentra cerrada' });
    }

    const movimiento = await registrarMovimientoCaja({
      empresaId: req.empresa.id,
      usuarioId: req.usuario.id,
      fecha: fecha || new Date(),
      tipo,
      monto: montoNum,
      descripcion: descripcion || (tipo === 'INGRESO' ? 'Ingreso manual de caja' : 'Egreso manual de caja'),
      categoria: categoria || 'MANUAL',
      referencia: referencia || null,
      cajaFisicaId,
      ...(clave ? { metadata: { idempotencyKey: clave } } : {}),
    });

    const data = await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha: fecha || new Date(), cajaFisicaId });
    res.status(201).json({ success: true, data: { movimiento, caja: data }, mensaje: 'Movimiento registrado' });
  } catch (error) {
    console.error('POST /caja/movimientos:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo registrar el movimiento de caja' });
  }
});

router.post('/cierre', permitirGestionarCaja, validarCajaHabilitada, async (req, res) => {
  try {
    const fecha = req.body?.fecha || new Date();
    const cajaFisicaId = cajaPedida(req);
    // cajaDiariaId: el tablero cierra una caja concreta del día (p. ej. la caja
    // general que tuvo ventas antes de activar el módulo de sucursales).
    const cajaDiariaId = leerCajaId(req.body?.cajaDiariaId);
    const dataCaja = cajaDiariaId
      ? await obtenerCajaDiariaPorId({ empresaId: req.empresa.id, id: cajaDiariaId })
      : await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha, cajaFisicaId });

    if (!dataCaja?.caja) {
      return res.status(404).json({ success: false, mensaje: 'No existe caja para la fecha indicada' });
    }

    if (dataCaja.caja.estado === 'CERRADA') {
      return res.status(400).json({ success: false, mensaje: 'La caja del día ya fue cerrada' });
    }

    let montoCierreReal = Number(req.body?.montoCierreReal || 0);
    let diferenciaCierre = Number((montoCierreReal - Number(dataCaja.resumen.totalEsperado || 0)).toFixed(2));
    // Con conteo por denominación suma el servidor; sin él se conserva el cierre
    // con un solo total (plan Lite, móvil y versiones anteriores).
    let arqueoCierre;
    if (req.body?.arqueo !== undefined) {
      if (!permiteOperacionDiaria(req.empresa)) {
        return res.status(403).json({ success: false, mensaje: 'El conteo por denominación requiere un plan con operación avanzada.' });
      }
      const conteo = cierreArqueo.datosDeCierre({
        detalle: req.body.arqueo,
        esperado: dataCaja.resumen.totalEsperado,
        observacion: req.body.observacionesCierre,
        usuario: req.usuario,
      });
      arqueoCierre = conteo.arqueo;
      montoCierreReal = conteo.montoCierreReal;
      diferenciaCierre = conteo.diferencia;
    }

    const actualizada = await prisma.cajas_diarias.update({
      where: { id: dataCaja.caja.id },
      data: {
        estado: 'CERRADA',
        montoCierreReal,
        diferenciaCierre,
        arqueoCierre,
        observacionesCierre: req.body?.observacionesCierre || null,
        usuarioCierreId: req.usuario.id,
        closedAt: new Date(),
      },
    });

    const data = cajaDiariaId
      ? await obtenerCajaDiariaPorId({ empresaId: req.empresa.id, id: cajaDiariaId })
      : await obtenerCajaConResumen({ empresaId: req.empresa.id, fecha, cajaFisicaId });
    res.json({ success: true, data: { ...data, caja: actualizada }, mensaje: 'Caja cerrada correctamente' });
  } catch (error) {
    if (error instanceof cierreArqueo.ErrorArqueo) {
      return res.status(error.status).json({ success: false, mensaje: error.message });
    }
    console.error('POST /caja/cierre:', error);
    res.status(500).json({ success: false, mensaje: 'No se pudo cerrar la caja' });
  }
});

const responderArqueo = (accion) => async (req, res) => {
  try {
    res.json({ success: true, data: await accion(req) });
  } catch (error) {
    if (error instanceof cierreArqueo.ErrorArqueo) {
      return res.status(error.status).json({ success: false, mensaje: error.message });
    }
    console.error(`${req.method} /caja${req.path}:`, error);
    res.status(500).json({ success: false, mensaje: 'No se pudo completar la operación de caja' });
  }
};

// Diferencias de efectivo: se muestran hasta que se cuadren; no se descartan.
router.get('/diferencias', permitirVerCaja, exigirOperacionDiaria, validarCajaHabilitada, responderArqueo(
  (req) => cierreArqueo.listarDiferencias(prisma, req.empresa.id),
));

router.post('/:id/recuento', permitirGestionarCaja, exigirOperacionDiaria, validarCajaHabilitada, responderArqueo(
  (req) => cierreArqueo.recontar(prisma, {
    empresaId: req.empresa.id, id: leerCajaId(req.params.id) || 0, usuario: req.usuario,
    detalle: req.body?.arqueo, observacion: req.body?.observacion,
  }),
));

router.post('/:id/movimiento-faltante', permitirGestionarCaja, exigirOperacionDiaria, validarCajaHabilitada, responderArqueo(
  (req) => cierreArqueo.registrarFaltante(prisma, {
    empresaId: req.empresa.id, id: leerCajaId(req.params.id) || 0, usuario: req.usuario,
    tipo: req.body?.tipo, monto: req.body?.monto, motivo: req.body?.motivo,
  }),
));

module.exports = router;
