const express = require('express'), prisma = require('../config/prisma');
const { proteger, autorizarPermiso } = require('../middleware/auth');
const { requiereModulo } = require('../middleware/modulos');
const { exigirOperacionDiaria } = require('../utils/operacionDiaria');
const { consultarKardex, periodoKardex } = require('../utils/kardexValorizado');
const router = express.Router();
router.get('/:id', proteger, exigirOperacionDiaria, autorizarPermiso('inventario.ver'), requiereModulo('inventarioHabilitado'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647) return res.status(400).json({ success: false, mensaje: 'Producto no válido.' });
  try { periodoKardex(req.query); } catch (error) { return res.status(400).json({ success: false, mensaje: error.message }); }
  try {
    const resultado = await consultarKardex(req.prisma || prisma, req.empresa.id, id, req.query);
    if (!resultado) return res.status(404).json({ success: false, mensaje: 'Producto no encontrado.' });
    if (['xlsx', 'pdf'].includes(req.query.formato)) {
      const columnas = [['fechaLocal','Fecha',22],['tipo','Tipo',14],['referencia','Referencia',24],['entrada','Entrada',12],['salida','Salida',12],['costo','Costo unitario',15],['valorEntrada','Valor entrada',15],['valorSalida','Valor salida',15],['saldoStock','Saldo unidades',15],['saldoValor','Saldo USD',17]].map(([campo, titulo, ancho]) => ({ campo, titulo, ancho }));
      const tabla = { titulo: 'Kardex valorizado', subtitulo: `${req.empresa.razonSocial} · ${resultado.producto.codigoPrincipal} · ${resultado.producto.nombre}`, columnas, filas: [{ tipo: 'APERTURA', saldoStock: resultado.apertura.stock, saldoValor: resultado.apertura.valor }, ...resultado.filas, { tipo: 'CIERRE', saldoStock: resultado.cierre.stock, saldoValor: resultado.cierre.valor }], avisos: [resultado.metodo, ...resultado.advertencias] };
      const formato = req.query.formato;
      const archivo = await require('../utils/exportarTabla')[formato === 'pdf' ? 'tablaPdf' : 'tablaExcel'](tabla);
      return res.type(formato === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').attachment(`kardex-${id}.${formato}`).send(archivo);
    }
    res.json({ success: true, data: resultado });
  } catch (error) { console.error('Kardex:', error); res.status(500).json({ success: false, mensaje: 'No se pudo generar el Kardex.' }); }
});
module.exports = router;
