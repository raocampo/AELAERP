/**
 * AELA — Módulo de Bancos
 * Gestión de cuentas bancarias de la empresa, movimientos y cheques.
 * El CRUD de cuentas bancarias (abajo) está disponible en cualquier plan —
 * lo necesita cualquier tenant que cobre en POS con transferencia/tarjeta/
 * app, tenga o no el módulo contable de Bancos. El resto (movimientos,
 * libro, conciliación, cheques) sí requiere plan Medium/Pro + módulo
 * 'bancosHabilitado' — ver el segundo bloque de `router.use` más abajo.
 */
const express = require('express');
const prisma = require('../config/prisma');
const ExcelJS = require('exceljs');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { soloMediumOPro } = require('../middleware/edition');
const { requiereModulo } = require('../middleware/modulos');
const { tienePermiso } = require('../utils/roles');
const { crearAsientoMovimientoBancario, siguienteNumeroGenerico } = require('../utils/contabilidad');
const {
  enviarComprobanteBancarioPdf, CATEGORIA_POR_TIPO_MOVIMIENTO, fmtMoney,
} = require('../utils/comprobanteBancarioPdf');
const { enviarLibroBancosPdf } = require('../utils/libroBancosPdf');

// Mismo patrón de estilo ya usado en reportes de Contabilidad (routes/contabilidad.js)
// — exceljs sí persiste estilos reales de celda al reabrir el archivo.
const FORMATO_MONEDA_XLSX = '"$"#,##0.00';
const ESTILO_ENCABEZADO_XLSX = {
  font: { bold: true, color: { argb: 'FF1E293B' } },
  fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } },
  border: { bottom: { style: 'thin', color: { argb: 'FF94A3B8' } } },
};

// Prefijo de comprobante por categoría de movimiento — equivalente a los
// "Comprobantes de ingreso/pago/crédito/débito" de otros ERP contables.
const PREFIJO_COMPROBANTE = {
  DEPOSITO: 'ING', TRANSFERENCIA_IN: 'ING',
  RETIRO: 'EGR', TRANSFERENCIA_OUT: 'EGR', CHEQUE: 'EGR',
  NOTA_CREDITO: 'NC', NOTA_DEBITO: 'ND', AJUSTE: 'AJU',
};

const router = express.Router();

router.use(proteger);

// ============================================================
// HELPERS
// ============================================================
function parseIntSafe(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

// req.empresa.id refleja la empresa ACTIVA (EmpresaSwitcher / cambiar-empresa en
// Macro Empresa). req.usuario.empresaId es la empresa BASE del usuario y nunca
// cambia al cambiar de empresa — usarlo aquí hacía que Bancos operara siempre
// sobre la empresa base del usuario, ignorando a qué empresa había cambiado.
function obtenerEmpresaId(req) {
  return req.empresa?.id ?? req.usuario?.empresaId ?? 1;
}

// ============================================================
// CUENTAS BANCARIAS
// ============================================================

// GET /api/bancos — lista cuentas bancarias
// 'bancos.consultar' (roles operativos de POS) además de 'bancos.ver' —
// necesitan ver el nombre de las cuentas para cobrar con transferencia/
// tarjeta, sin que eso les dé acceso al Libro de Bancos completo.
router.get('/', autorizarPermiso(['bancos.ver', 'bancos.consultar']), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const soloConsulta = !tienePermiso(req.usuario.rol, 'bancos.ver', req.usuario.permisosExtra);
    const cuentas = await prisma.bancos.findMany({
      where: { empresaId, activo: true },
      // Un rol con solo 'bancos.consultar' (facturador/cajero/etc.) recibe
      // exclusivamente id/nombre — sin saldos, movimientos ni cuenta contable.
      select: soloConsulta
        ? { id: true, nombre: true }
        : {
            id: true, empresaId: true, nombre: true, banco: true, tipoCuenta: true,
            numeroCuenta: true, titular: true, saldoInicial: true, cuentaContableId: true,
            activo: true, createdAt: true, updatedAt: true,
            cuentaContable: { select: { codigo: true, nombre: true } },
            _count: { select: { movimientos: true, cheques: true } },
          },
      orderBy: { nombre: 'asc' },
    });
    res.json({ success: true, data: cuentas });
  } catch (error) {
    console.error('GET /bancos:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener cuentas bancarias' });
  }
});

// GET /api/bancos/:id — detalle de cuenta
router.get('/:id', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const id = parseIntSafe(req.params.id);
    if (!id) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({
      where: { id, empresaId },
      include: {
        cuentaContable: { select: { codigo: true, nombre: true } },
      },
    });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });
    res.json({ success: true, data: cuenta });
  } catch (error) {
    console.error('GET /bancos/:id:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener cuenta bancaria' });
  }
});

// POST /api/bancos — crear cuenta bancaria
router.post('/', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const { nombre, banco, tipoCuenta, numeroCuenta, titular, saldoInicial, cuentaContableId } = req.body;
    if (!nombre || !banco || !numeroCuenta) {
      return res.status(400).json({ success: false, mensaje: 'nombre, banco y numeroCuenta son obligatorios' });
    }
    const nueva = await prisma.bancos.create({
      data: {
        empresaId,
        nombre: String(nombre).trim(),
        banco: String(banco).trim(),
        tipoCuenta: String(tipoCuenta || 'CORRIENTE').toUpperCase(),
        numeroCuenta: String(numeroCuenta).trim(),
        titular: titular ? String(titular).trim() : null,
        saldoInicial: parseFloat(saldoInicial) || 0,
        cuentaContableId: cuentaContableId ? parseIntSafe(cuentaContableId) : null,
      },
      include: {
        cuentaContable: { select: { codigo: true, nombre: true } },
      },
    });
    res.status(201).json({ success: true, data: nueva });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ success: false, mensaje: 'Ya existe una cuenta con ese número en esta empresa' });
    }
    console.error('POST /bancos:', error);
    res.status(500).json({ success: false, mensaje: 'Error al crear cuenta bancaria' });
  }
});

// PUT /api/bancos/:id — editar cuenta
router.put('/:id', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const id = parseIntSafe(req.params.id);
    if (!id) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const actual = await prisma.bancos.findFirst({ where: { id, empresaId } });
    if (!actual) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    const { nombre, banco, tipoCuenta, numeroCuenta, titular, saldoInicial, cuentaContableId, activo } = req.body;

    const actualizado = await prisma.bancos.update({
      where: { id },
      data: {
        nombre:   nombre      ? String(nombre).trim()   : undefined,
        banco:    banco       ? String(banco).trim()    : undefined,
        tipoCuenta: tipoCuenta ? String(tipoCuenta).toUpperCase() : undefined,
        numeroCuenta: numeroCuenta ? String(numeroCuenta).trim() : undefined,
        titular:  titular !== undefined ? (titular || null) : undefined,
        saldoInicial: saldoInicial !== undefined ? (parseFloat(saldoInicial) || 0) : undefined,
        cuentaContableId: cuentaContableId !== undefined ? (parseIntSafe(cuentaContableId) || null) : undefined,
        activo: activo !== undefined ? Boolean(activo) : undefined,
      },
      include: {
        cuentaContable: { select: { codigo: true, nombre: true } },
      },
    });
    res.json({ success: true, data: actualizado });
  } catch (error) {
    console.error('PUT /bancos/:id:', error);
    res.status(500).json({ success: false, mensaje: 'Error al actualizar cuenta bancaria' });
  }
});

// DELETE /api/bancos/:id — desactivar (no eliminar físico si tiene movimientos)
router.delete('/:id', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const id = parseIntSafe(req.params.id);
    if (!id) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({
      where: { id, empresaId },
      include: { _count: { select: { movimientos: true } } },
    });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    if (cuenta._count.movimientos > 0) {
      // Tiene movimientos: solo desactivar
      await prisma.bancos.update({ where: { id }, data: { activo: false } });
      return res.json({ success: true, mensaje: 'Cuenta bancaria desactivada (tiene movimientos registrados)' });
    }

    await prisma.bancos.delete({ where: { id } });
    res.json({ success: true, mensaje: 'Cuenta bancaria eliminada' });
  } catch (error) {
    console.error('DELETE /bancos/:id:', error);
    res.status(500).json({ success: false, mensaje: 'Error al eliminar cuenta bancaria' });
  }
});

// ============================================================
// A partir de aquí: funcionalidad contable completa de Bancos (libro,
// conciliación, cheques, contabilización) — SÍ requiere plan Medium/Pro y
// el módulo 'bancosHabilitado'. El CRUD de cuentas bancarias de arriba
// queda disponible para cualquier plan (incluido Lite): un tenant que solo
// tiene Facturación/POS igual necesita poder dar de alta una cuenta para
// asociarla a pagos con transferencia/tarjeta/app, sin que eso le active
// Libro de Bancos, conciliación ni cheques.
// ============================================================
router.use(soloMediumOPro);
router.use(requiereModulo('bancosHabilitado'));

// ============================================================
// MOVIMIENTOS BANCARIOS
// ============================================================

// GET /api/bancos/:id/movimientos — libro de banco (mayorizacion)
router.get('/:id/movimientos', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    const { fechaDesde, fechaHasta, tipo, conciliado, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const where = { bancoId, empresaId };
    if (fechaDesde || fechaHasta) {
      where.fecha = {};
      if (fechaDesde) where.fecha.gte = new Date(fechaDesde);
      if (fechaHasta) {
        const fd = new Date(fechaHasta);
        fd.setHours(23, 59, 59, 999);
        where.fecha.lte = fd;
      }
    }
    if (tipo) where.tipo = tipo.toUpperCase();
    if (conciliado !== undefined) where.conciliado = conciliado === 'true';

    const [total, movimientos] = await Promise.all([
      prisma.movimientos_bancarios.count({ where }),
      prisma.movimientos_bancarios.findMany({
        where,
        include: {
          cheque: { select: { numero: true, beneficiario: true, estado: true } },
        },
        orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
        skip,
        take: parseInt(limit),
      }),
    ]);

    // Comprobante bancario que generó cada movimiento (si vino de uno) — el
    // frontend lo usa para las acciones Editar/Anular del Libro de Bancos,
    // que redirigen al mismo flujo seguro de Comprobantes (reversa el
    // asiento, nunca lo edita in situ) en vez de reinventarlo acá.
    const movIds = movimientos.map((m) => m.id);
    const comprobantesLigados = movIds.length
      ? await prisma.$queryRaw`
          SELECT id, numero, tipo, estado, "movimientoId"
          FROM "comprobantes_bancarios"
          WHERE "movimientoId" = ANY(${movIds}::int[]) AND "empresaId" = ${empresaId}
        `
      : [];
    const comprobantePorMov = new Map(comprobantesLigados.map((c) => [Number(c.movimientoId), c]));

    // Calcular saldo acumulado desde saldoInicial
    let saldoAcumulado = parseFloat(cuenta.saldoInicial);
    const movimientosConSaldo = movimientos.map((m) => {
      saldoAcumulado += parseFloat(m.debe) - parseFloat(m.haber);
      const comp = comprobantePorMov.get(m.id);
      // Movimientos creados antes de este fix guardaron el N° de
      // comprobante en "referencia" en vez de "numero" (bug real, ver
      // POST/PUT /comprobantes-bancarios) — se completa acá para no
      // depender de un backfill sobre datos reales.
      return {
        ...m,
        numero: m.numero || m.referencia,
        saldoAcumulado,
        comprobante: comp ? { id: Number(comp.id), numero: comp.numero, tipo: comp.tipo, estado: comp.estado } : null,
      };
    });

    res.json({
      success: true,
      data: movimientosConSaldo,
      meta: { total, page: parseInt(page), limit: parseInt(limit), saldoInicial: parseFloat(cuenta.saldoInicial) },
    });
  } catch (error) {
    console.error('GET /bancos/:id/movimientos:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener movimientos' });
  }
});

// GET /api/bancos/:id/libro/pdf — PDF del Libro de Bancos (mismo listado que
// LibroBancos.jsx, incluida la columna "Conc." — sirve tanto para "imprimir
// el libro" como para la conciliación, es la misma tabla).
// Datos del Libro de Bancos de una cuenta en un período — compartido entre
// el PDF y el Excel para que ambos muestren exactamente los mismos números.
async function obtenerDatosLibroBancos(empresaId, bancoId, query) {
  const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
  if (!cuenta) return null;

  const { desde, hasta } = query;
  const where = { bancoId, empresaId };
  if (desde || hasta) {
    where.fecha = {};
    if (desde) where.fecha.gte = new Date(desde);
    if (hasta) {
      const fh = new Date(hasta);
      fh.setHours(23, 59, 59, 999);
      where.fecha.lte = fh;
    }
  }

  // Saldo anterior real: saldoInicial + todo lo ocurrido ANTES de "desde"
  // (mismo cálculo que ya hacía el frontend en 2 consultas — se centraliza
  // acá para que el reporte no dependa de que el cliente se lo pase).
  let saldoAnterior = parseFloat(cuenta.saldoInicial);
  if (desde) {
    const previos = await prisma.movimientos_bancarios.aggregate({
      where: { bancoId, empresaId, fecha: { lt: new Date(desde) } },
      _sum: { debe: true, haber: true },
    });
    saldoAnterior += Number(previos._sum.debe || 0) - Number(previos._sum.haber || 0);
  }

  const movimientos = await prisma.movimientos_bancarios.findMany({
    where,
    orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
  });

  let saldoAcumulado = saldoAnterior;
  const totalDebe = movimientos.reduce((s, m) => s + Number(m.debe), 0);
  const totalHaber = movimientos.reduce((s, m) => s + Number(m.haber), 0);
  const filas = movimientos.map((m) => {
    saldoAcumulado += Number(m.debe) - Number(m.haber);
    // Ver comentario equivalente en GET /:id/movimientos — movimientos
    // creados antes del fix tienen el N° de comprobante en "referencia"
    // en vez de "numero".
    return { ...m, numero: m.numero || m.referencia, saldoAcumulado };
  });

  return { cuenta, saldoAnterior, totalDebe, totalHaber, saldoFinal: saldoAcumulado, movimientos: filas };
}

router.get('/:id/libro/pdf', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const datos = await obtenerDatosLibroBancos(empresaId, bancoId, req.query);
    if (!datos) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });
    const { cuenta, saldoAnterior, totalDebe, totalHaber, saldoFinal, movimientos } = datos;
    const { desde, hasta } = req.query;

    const configSri = await prisma.configuracion_sri.findFirst({ where: { empresaId, activo: true } });

    await enviarLibroBancosPdf(res, {
      cuenta: { nombre: cuenta.nombre, banco: cuenta.banco, tipoCuenta: cuenta.tipoCuenta, numeroCuenta: cuenta.numeroCuenta },
      periodo: { desde: desde || null, hasta: hasta || null },
      saldoAnterior, totalDebe, totalHaber, saldoFinal,
      movimientos,
    }, configSri, `Libro-de-Bancos-${cuenta.nombre.replace(/\s+/g, '-')}`);
  } catch (error) {
    console.error('GET /bancos/:id/libro/pdf:', error);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'No se pudo generar el Libro de Bancos' });
  }
});

// GET /api/bancos/:id/libro/excel — mismo Libro de Bancos/conciliación en
// Excel, para que el cliente analice o corrobore los movimientos fuera del
// sistema (filtrar, sumar, cruzar contra su propio extracto bancario).
router.get('/:id/libro/excel', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const datos = await obtenerDatosLibroBancos(empresaId, bancoId, req.query);
    if (!datos) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });
    const { cuenta, saldoAnterior, totalDebe, totalHaber, saldoFinal, movimientos } = datos;
    const { desde, hasta } = req.query;

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'AELA ERP';
    workbook.created = new Date();
    const ws = workbook.addWorksheet('Libro de Bancos');
    ws.columns = [
      { width: 12 }, { width: 16 }, { width: 16 }, { width: 40 }, { width: 16 },
      { width: 14 }, { width: 14 }, { width: 14 }, { width: 8 },
    ];

    const filaTitulo = ws.addRow([`Libro de Bancos — ${cuenta.nombre}${cuenta.banco ? ` (${cuenta.banco})` : ''}`]);
    ws.mergeCells(filaTitulo.number, 1, filaTitulo.number, 9);
    filaTitulo.getCell(1).font = { bold: true, size: 12 };

    const filaPeriodo = ws.addRow([`Período: ${desde || '(inicio)'} a ${hasta || '(hoy)'}`]);
    ws.mergeCells(filaPeriodo.number, 1, filaPeriodo.number, 9);
    filaPeriodo.getCell(1).font = { italic: true, color: { argb: 'FF64748B' } };

    const filaResumen = ws.addRow([
      `Saldo anterior $${saldoAnterior.toFixed(2)}  ·  Total ingresos $${totalDebe.toFixed(2)}  ·  ` +
      `Total egresos $${totalHaber.toFixed(2)}  ·  Saldo al cierre $${saldoFinal.toFixed(2)}`,
    ]);
    ws.mergeCells(filaResumen.number, 1, filaResumen.number, 9);
    filaResumen.getCell(1).font = { italic: true, color: { argb: 'FF64748B' } };

    ws.addRow([]);

    const filaEncabezado = ws.addRow(['Fecha', 'N°', 'Tipo', 'Concepto', 'Referencia', 'Debe', 'Haber', 'Saldo', 'Conc.']);
    filaEncabezado.eachCell((cell) => Object.assign(cell, ESTILO_ENCABEZADO_XLSX));

    movimientos.forEach((m) => {
      const fila = ws.addRow([
        new Date(m.fecha), m.numero || '', String(m.tipo || '').replace(/_/g, ' '), m.concepto || '', m.referencia || '',
        Number(m.debe || 0), Number(m.haber || 0), Number(m.saldoAcumulado || 0),
        m.conciliado ? 'SI' : '',
      ]);
      fila.getCell(1).numFmt = 'dd/mm/yyyy';
      fila.getCell(6).numFmt = FORMATO_MONEDA_XLSX;
      fila.getCell(7).numFmt = FORMATO_MONEDA_XLSX;
      fila.getCell(8).numFmt = FORMATO_MONEDA_XLSX;
    });

    const filaTotal = ws.addRow(['', '', '', '', 'TOTALES', totalDebe, totalHaber, saldoFinal, '']);
    filaTotal.font = { bold: true };
    filaTotal.getCell(6).numFmt = FORMATO_MONEDA_XLSX;
    filaTotal.getCell(7).numFmt = FORMATO_MONEDA_XLSX;
    filaTotal.getCell(8).numFmt = FORMATO_MONEDA_XLSX;

    ws.views = [{ state: 'frozen', ySplit: filaEncabezado.number }];

    const nombreArchivo = `Libro-de-Bancos-${cuenta.nombre.replace(/\s+/g, '-')}`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}.xlsx"`);
    await workbook.xlsx.write(res);
    return res.end();
  } catch (error) {
    console.error('GET /bancos/:id/libro/excel:', error);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'No se pudo generar el Excel del Libro de Bancos' });
  }
});

// GET /api/bancos/movimientos/:movId/comprobante — PDF imprimible del comprobante
// (ingreso / egreso / nota de crédito / nota de débito / ajuste) de un movimiento
// del Libro de Bancos. Mismo diseño que el Recibo de Cobro de CxC.
router.get('/movimientos/:movId/comprobante', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const movId = parseIntSafe(req.params.movId);
    if (!movId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const mov = await prisma.movimientos_bancarios.findFirst({
      where: { id: movId, empresaId },
      include: {
        banco: { select: { nombre: true, banco: true, tipoCuenta: true, numeroCuenta: true } },
        cheque: { select: { numero: true, beneficiario: true } },
        pagoProveedor: { select: { numero: true, proveedorId: true, metodoPago: true } },
        asiento: {
          select: {
            numero: true,
            detalles: { select: { debe: true, haber: true, cuenta: { select: { codigo: true, nombre: true } } } },
          },
        },
      },
    });
    if (!mov) return res.status(404).json({ success: false, mensaje: 'Movimiento no encontrado' });

    const proveedor = mov.pagoProveedor?.proveedorId
      ? await prisma.proveedores.findFirst({
        where: { id: mov.pagoProveedor.proveedorId, empresaId },
        select: { razonSocial: true, identificacion: true },
      })
      : null;

    const categoria = CATEGORIA_POR_TIPO_MOVIMIENTO[mov.tipo] || 'AJUSTE';
    const anulado = /^\[ANULADO\]/i.test(mov.concepto || '');
    const monto = Number(mov.debe) > 0 ? Number(mov.debe) : Number(mov.haber);
    const esIngreso = Number(mov.debe) > 0;

    const nombreTercero = proveedor?.razonSocial || mov.cheque?.beneficiario || null;
    const filas = [
      [esIngreso ? 'Recibido de:' : 'Pagado a:', nombreTercero
        ? `${nombreTercero}${proveedor?.identificacion ? ` (${proveedor.identificacion})` : ''}`
        : null, true],
      ['Cuenta bancaria:', mov.banco
        ? `${mov.banco.banco} — ${mov.banco.tipoCuenta} ${mov.banco.numeroCuenta}` : null],
      ['Tipo de movimiento:', mov.tipo.replace(/_/g, ' ')],
      ['Concepto:', String(mov.concepto || '').replace(/^\[ANULADO\]\s*/i, '')],
      ['Cheque Nº:', mov.cheque?.numero],
      ['Referencia:', mov.referencia],
      ['Pago a proveedor:', mov.pagoProveedor?.numero],
      ['Asiento contable:', mov.asiento?.numero],
    ];

    const tablas = mov.asiento?.detalles?.length ? [{
      titulo: 'Distribución contable',
      columnas: [
        { titulo: 'Código', ancho: 80 },
        { titulo: 'Cuenta' },
        { titulo: 'Debe', ancho: 70, alinear: 'right' },
        { titulo: 'Haber', ancho: 70, alinear: 'right' },
      ],
      filas: mov.asiento.detalles.map((d) => [
        d.cuenta.codigo, d.cuenta.nombre,
        Number(d.debe) ? fmtMoney(d.debe) : '', Number(d.haber) ? fmtMoney(d.haber) : '',
      ]),
    }] : [];

    const configSri = await prisma.configuracion_sri.findFirst({ where: { empresaId, activo: true } });
    await enviarComprobanteBancarioPdf(res, {
      categoria, numero: mov.numero || `MOV-${mov.id}`, fecha: mov.fecha, anulado, monto,
      filas, tablas, observaciones: mov.observaciones,
    }, configSri, `Comprobante-${mov.numero || mov.id}`);
  } catch (error) {
    console.error('GET /bancos/movimientos/:movId/comprobante:', error);
    if (!res.headersSent) res.status(500).json({ success: false, mensaje: 'No se pudo generar el comprobante' });
  }
});

// POST /api/bancos/:id/movimientos — registrar movimiento
router.post('/:id/movimientos', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    const { fecha, tipo, concepto, referencia, debe, haber, observaciones, cuentaContrapartidaId } = req.body;

    const TIPOS_VALIDOS = ['DEPOSITO', 'RETIRO', 'TRANSFERENCIA_IN', 'TRANSFERENCIA_OUT', 'CHEQUE', 'NOTA_DEBITO', 'NOTA_CREDITO', 'AJUSTE'];
    if (!TIPOS_VALIDOS.includes(String(tipo).toUpperCase())) {
      return res.status(400).json({ success: false, mensaje: `Tipo inválido. Válidos: ${TIPOS_VALIDOS.join(', ')}` });
    }
    if (!concepto) return res.status(400).json({ success: false, mensaje: 'concepto es obligatorio' });

    const debeNum  = parseFloat(debe)  || 0;
    const haberNum = parseFloat(haber) || 0;
    if (debeNum < 0 || haberNum < 0) {
      return res.status(400).json({ success: false, mensaje: 'Los valores debe/haber no pueden ser negativos' });
    }
    if (debeNum === 0 && haberNum === 0) {
      return res.status(400).json({ success: false, mensaje: 'Ingrese un valor en debe o haber' });
    }

    const tipoNorm = String(tipo).toUpperCase();
    const fechaMov = fecha ? new Date(fecha) : new Date();
    const numero = await siguienteNumeroGenerico({
      modelo: 'movimientos_bancarios',
      prefijo: PREFIJO_COMPROBANTE[tipoNorm] || 'MOV',
      empresaId, fecha: fechaMov,
    });

    const nuevo = await prisma.movimientos_bancarios.create({
      data: {
        bancoId,
        empresaId,
        fecha: fechaMov,
        tipo: tipoNorm,
        numero,
        concepto: String(concepto).trim(),
        referencia: referencia ? String(referencia).trim() : null,
        debe: debeNum,
        haber: haberNum,
        observaciones: observaciones ? String(observaciones).trim() : null,
      },
    });

    let advertenciaContable = null;
    if (cuentaContrapartidaId) {
      try {
        await crearAsientoMovimientoBancario({
          movimientoId: nuevo.id,
          cuentaContrapartidaId: parseIntSafe(cuentaContrapartidaId),
          usuarioId: req.usuario?.id || null,
          fecha: nuevo.fecha,
          db: req.prisma,
        });
      } catch (contErr) {
        console.error('Error creando asiento de movimiento bancario:', contErr.message);
        advertenciaContable = contErr.message;
      }
    } else {
      advertenciaContable = 'No se seleccionó cuenta contrapartida: el movimiento fue registrado sin asiento contable. Puede contabilizarlo después desde el detalle del movimiento.';
    }

    res.status(201).json({ success: true, data: nuevo, advertenciaContable });
  } catch (error) {
    console.error('POST /bancos/:id/movimientos:', error);
    res.status(500).json({ success: false, mensaje: 'Error al registrar movimiento' });
  }
});

// POST /api/bancos/movimientos/:movId/contabilizar — crear asiento para un movimiento sin asiento
router.post('/movimientos/:movId/contabilizar', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const movId = parseIntSafe(req.params.movId);
    if (!movId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { cuentaContrapartidaId } = req.body;
    if (!cuentaContrapartidaId) {
      return res.status(400).json({ success: false, mensaje: 'Se requiere cuentaContrapartidaId para crear el asiento' });
    }

    const mov = await prisma.movimientos_bancarios.findFirst({ where: { id: movId, empresaId } });
    if (!mov) return res.status(404).json({ success: false, mensaje: 'Movimiento no encontrado' });
    if (mov.asientoId) return res.status(409).json({ success: false, mensaje: 'El movimiento ya tiene un asiento contable' });

    const resultado = await crearAsientoMovimientoBancario({
      movimientoId: mov.id,
      cuentaContrapartidaId: parseIntSafe(cuentaContrapartidaId),
      usuarioId: req.usuario?.id || null,
      fecha: mov.fecha,
      db: req.prisma,
    });

    res.json({ success: true, data: resultado, mensaje: 'Asiento contable creado correctamente' });
  } catch (error) {
    console.error('POST /bancos/movimientos/:movId/contabilizar:', error);
    res.status(500).json({ success: false, mensaje: error.message || 'Error al contabilizar movimiento' });
  }
});

// POST /api/bancos/:id/contabilizar-pendientes — contabilizar en lote todos los movimientos sin asiento
router.post('/:id/contabilizar-pendientes', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { cuentaContrapartidaId } = req.body;
    if (!cuentaContrapartidaId) {
      return res.status(400).json({ success: false, mensaje: 'Se requiere cuentaContrapartidaId' });
    }

    const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });
    if (!cuenta.cuentaContableId) {
      return res.status(400).json({
        success: false,
        mensaje: 'La cuenta bancaria no tiene cuenta contable vinculada. Vé a Bancos → Editar cuenta → asigna una Cuenta Contable primero.',
      });
    }

    const pendientes = await prisma.movimientos_bancarios.findMany({
      where: { bancoId, empresaId, asientoId: null },
      orderBy: { fecha: 'asc' },
    });

    let contabilizados = 0;
    const errores = [];

    for (const mov of pendientes) {
      try {
        await crearAsientoMovimientoBancario({
          movimientoId: mov.id,
          cuentaContrapartidaId: parseIntSafe(cuentaContrapartidaId),
          usuarioId: req.usuario?.id || null,
          fecha: mov.fecha,
          db: req.prisma,
        });
        contabilizados += 1;
      } catch (e) {
        errores.push({ movimientoId: mov.id, error: e.message });
      }
    }

    res.json({
      success: true,
      mensaje: `${contabilizados} de ${pendientes.length} movimientos contabilizados`,
      contabilizados,
      total: pendientes.length,
      errores: errores.length > 0 ? errores : undefined,
    });
  } catch (error) {
    console.error('POST /bancos/:id/contabilizar-pendientes:', error);
    res.status(500).json({ success: false, mensaje: 'Error al contabilizar movimientos pendientes' });
  }
});

// PATCH /api/bancos/movimientos/:movId/conciliar — marcar/desmarcar conciliado
router.patch('/movimientos/:movId/conciliar', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const movId = parseIntSafe(req.params.movId);
    if (!movId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { conciliado } = req.body;
    const mov = await prisma.movimientos_bancarios.findFirst({ where: { id: movId, empresaId } });
    if (!mov) return res.status(404).json({ success: false, mensaje: 'Movimiento no encontrado' });

    await prisma.movimientos_bancarios.update({ where: { id: movId }, data: { conciliado: Boolean(conciliado) } });
    res.json({ success: true });
  } catch (error) {
    console.error('PATCH /bancos/movimientos/:movId/conciliar:', error);
    res.status(500).json({ success: false, mensaje: 'Error al actualizar conciliación' });
  }
});

// PATCH /api/bancos/:id/movimientos/conciliar-lote — conciliar/desconciliar múltiples
router.patch('/:id/movimientos/conciliar-lote', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { ids, conciliado } = req.body;
    if (!Array.isArray(ids) || ids.length === 0) {
      return res.status(400).json({ success: false, mensaje: 'ids debe ser un arreglo no vacío' });
    }

    const result = await prisma.movimientos_bancarios.updateMany({
      where: { id: { in: ids.map((id) => parseInt(id, 10)) }, bancoId, empresaId },
      data: { conciliado: Boolean(conciliado) },
    });
    res.json({ success: true, data: { count: result.count } });
  } catch (error) {
    console.error('PATCH /bancos/:id/movimientos/conciliar-lote:', error);
    res.status(500).json({ success: false, mensaje: 'Error al conciliar movimientos' });
  }
});

// DELETE /api/bancos/movimientos/:movId — eliminar movimiento manual
router.delete('/movimientos/:movId', autorizarPermiso('bancos.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const movId = parseIntSafe(req.params.movId);
    if (!movId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const mov = await prisma.movimientos_bancarios.findFirst({ where: { id: movId, empresaId } });
    if (!mov) return res.status(404).json({ success: false, mensaje: 'Movimiento no encontrado' });
    if (mov.asientoId || mov.chequeId) {
      return res.status(400).json({ success: false, mensaje: 'No se puede eliminar un movimiento generado automáticamente' });
    }

    await prisma.movimientos_bancarios.delete({ where: { id: movId } });
    res.json({ success: true, mensaje: 'Movimiento eliminado' });
  } catch (error) {
    console.error('DELETE /bancos/movimientos/:movId:', error);
    res.status(500).json({ success: false, mensaje: 'Error al eliminar movimiento' });
  }
});

// GET /api/bancos/:id/saldo — saldo actual de la cuenta
router.get('/:id/saldo', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    const agg = await prisma.movimientos_bancarios.aggregate({
      where: { bancoId, empresaId },
      _sum: { debe: true, haber: true },
    });

    const totalDebe  = parseFloat(agg._sum.debe  || 0);
    const totalHaber = parseFloat(agg._sum.haber || 0);
    const saldo = parseFloat(cuenta.saldoInicial) + totalDebe - totalHaber;

    res.json({
      success: true,
      data: {
        id: cuenta.id,
        nombre: cuenta.nombre,
        saldoInicial: parseFloat(cuenta.saldoInicial),
        totalDebe,
        totalHaber,
        saldoActual: saldo,
      },
    });
  } catch (error) {
    console.error('GET /bancos/:id/saldo:', error);
    res.status(500).json({ success: false, mensaje: 'Error al calcular saldo' });
  }
});

// ============================================================
// CHEQUES
// ============================================================

// GET /api/bancos/cheques — lista de cheques de la empresa
router.get('/cheques/lista', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const { bancoId, estado, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const where = { empresaId };
    if (bancoId) where.bancoId = parseIntSafe(bancoId);
    if (estado) where.estado = estado.toUpperCase();

    const [total, cheques] = await Promise.all([
      prisma.cheques.count({ where }),
      prisma.cheques.findMany({
        where,
        include: {
          banco: { select: { nombre: true, banco: true } },
          proveedor: { select: { razonSocial: true, identificacion: true } },
        },
        orderBy: [{ fecha: 'desc' }, { id: 'desc' }],
        skip,
        take: parseInt(limit),
      }),
    ]);

    res.json({ success: true, data: cheques, meta: { total, page: parseInt(page), limit: parseInt(limit) } });
  } catch (error) {
    console.error('GET /bancos/cheques/lista:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener cheques' });
  }
});

// GET /api/bancos/:id/cheques — cheques de un banco específico
router.get('/:id/cheques', autorizarPermiso('bancos.ver'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const { estado } = req.query;
    const where = { bancoId, empresaId };
    if (estado) where.estado = estado.toUpperCase();

    const cheques = await prisma.cheques.findMany({
      where,
      include: {
        proveedor: { select: { razonSocial: true, identificacion: true } },
      },
      orderBy: [{ fecha: 'desc' }, { numero: 'asc' }],
    });
    res.json({ success: true, data: cheques });
  } catch (error) {
    console.error('GET /bancos/:id/cheques:', error);
    res.status(500).json({ success: false, mensaje: 'Error al obtener cheques' });
  }
});

// POST /api/bancos/:id/cheques — emitir cheque
router.post('/:id/cheques', autorizarPermiso('cheques.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const bancoId = parseIntSafe(req.params.id);
    if (!bancoId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const cuenta = await prisma.bancos.findFirst({ where: { id: bancoId, empresaId } });
    if (!cuenta) return res.status(404).json({ success: false, mensaje: 'Cuenta bancaria no encontrada' });

    const { numero, beneficiario, fecha, fechaVencimiento, monto, concepto, proveedorId, cuentaContrapartidaId } = req.body;
    if (!numero || !beneficiario || !monto) {
      return res.status(400).json({ success: false, mensaje: 'El número, el beneficiario y el monto son obligatorios' });
    }

    let movimientoId = null;
    const cheque = await prisma.$transaction(async (tx) => {
      const nuevoCheque = await tx.cheques.create({
        data: {
          bancoId,
          empresaId,
          numero: String(numero).trim(),
          beneficiario: String(beneficiario).trim(),
          fecha: fecha ? new Date(fecha) : new Date(),
          fechaVencimiento: fechaVencimiento ? new Date(fechaVencimiento) : null,
          monto: parseFloat(monto),
          concepto: concepto ? String(concepto).trim() : null,
          estado: 'PENDIENTE',
          proveedorId: proveedorId ? parseIntSafe(proveedorId) : null,
          usuarioId: req.usuario?.id || null,
        },
      });

      // Registrar movimiento de banco automáticamente
      const numeroComprobante = await siguienteNumeroGenerico({
        modelo: 'movimientos_bancarios', prefijo: PREFIJO_COMPROBANTE.CHEQUE,
        empresaId, fecha: nuevoCheque.fecha, tx,
      });
      const movimiento = await tx.movimientos_bancarios.create({
        data: {
          bancoId,
          empresaId,
          fecha: nuevoCheque.fecha,
          tipo: 'CHEQUE',
          numero: numeroComprobante,
          concepto: `Cheque #${nuevoCheque.numero} - ${nuevoCheque.beneficiario}`,
          referencia: nuevoCheque.numero,
          debe: 0,
          haber: parseFloat(monto),
          chequeId: nuevoCheque.id,
        },
      });
      movimientoId = movimiento.id;

      return nuevoCheque;
    });

    let advertenciaContableCheque = null;
    if (cuentaContrapartidaId) {
      try {
        await crearAsientoMovimientoBancario({
          movimientoId,
          cuentaContrapartidaId: parseIntSafe(cuentaContrapartidaId),
          usuarioId: req.usuario?.id || null,
          fecha: cheque.fecha,
          db: req.prisma,
        });
      } catch (contErr) {
        console.error('Error creando asiento de cheque:', contErr.message);
        advertenciaContableCheque = contErr.message;
      }
    } else {
      advertenciaContableCheque = 'Cheque registrado sin asiento contable. Puede contabilizarlo después desde Libro de Bancos.';
    }

    res.status(201).json({ success: true, data: cheque, advertenciaContable: advertenciaContableCheque });
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(409).json({ success: false, mensaje: 'Ya existe un cheque con ese número en esta cuenta' });
    }
    console.error('POST /bancos/:id/cheques:', error);
    res.status(500).json({ success: false, mensaje: 'Error al emitir cheque' });
  }
});

// PATCH /api/bancos/cheques/:chequeId/estado — cambiar estado del cheque
router.patch('/cheques/:chequeId/estado', autorizarPermiso('cheques.gestionar'), async (req, res) => {
  try {
    const empresaId = obtenerEmpresaId(req);
    const chequeId = parseIntSafe(req.params.chequeId);
    if (!chequeId) return res.status(400).json({ success: false, mensaje: 'ID inválido' });

    const ESTADOS_VALIDOS = ['PENDIENTE', 'COBRADO', 'ANULADO', 'PROTESTADO'];
    const { estado } = req.body;
    if (!ESTADOS_VALIDOS.includes(String(estado).toUpperCase())) {
      return res.status(400).json({ success: false, mensaje: `Estado inválido. Válidos: ${ESTADOS_VALIDOS.join(', ')}` });
    }

    const cheque = await prisma.cheques.findFirst({ where: { id: chequeId, empresaId } });
    if (!cheque) return res.status(404).json({ success: false, mensaje: 'Cheque no encontrado' });

    const actualizado = await prisma.cheques.update({
      where: { id: chequeId },
      data: { estado: estado.toUpperCase() },
    });
    res.json({ success: true, data: actualizado });
  } catch (error) {
    console.error('PATCH /bancos/cheques/:chequeId/estado:', error);
    res.status(500).json({ success: false, mensaje: 'Error al actualizar estado del cheque' });
  }
});

module.exports = router;
