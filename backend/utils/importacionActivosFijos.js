// ====================================
// Importación masiva de activos fijos desde Excel
// backend/utils/importacionActivosFijos.js
//
// Pensada para cargar los activos que la empresa ya tiene en libros (origen
// SALDO_INICIAL, sin asiento): la plantilla lleva costo, fechas, vida útil y
// depreciación acumulada al corte. La validación de cada fila la hace la
// misma función que el alta manual (routes/activosFijos.js); aquí solo se
// lee el archivo y se normalizan encabezados, números y fechas.
// ====================================

const ExcelJS = require('exceljs');
const { leerFilasDesdeExcel } = require('./importacionProductos');

const COLUMNAS = [
  { campo: 'codigo', titulo: 'Código', ancho: 12, nota: 'Opcional; vacío = AF-##### automático' },
  { campo: 'nombre', titulo: 'Nombre *', ancho: 34 },
  { campo: 'categoria', titulo: 'Categoría *', ancho: 16, nota: 'Código o nombre de la categoría (hoja Categorías)' },
  { campo: 'marca', titulo: 'Marca', ancho: 14 },
  { campo: 'modelo', titulo: 'Modelo', ancho: 14 },
  { campo: 'serie', titulo: 'Serie', ancho: 16 },
  { campo: 'ubicacion', titulo: 'Ubicación', ancho: 18 },
  { campo: 'responsable', titulo: 'Responsable', ancho: 18 },
  { campo: 'proveedorNombre', titulo: 'Proveedor', ancho: 22 },
  { campo: 'numeroFactura', titulo: 'N° factura', ancho: 18 },
  { campo: 'fechaAdquisicion', titulo: 'Fecha adquisición *', ancho: 16, nota: 'dd/mm/aaaa' },
  { campo: 'fechaInicioDepreciacion', titulo: 'Inicio depreciación', ancho: 16, nota: 'dd/mm/aaaa; primer mes que se depreciará en AELA' },
  { campo: 'costoAdquisicion', titulo: 'Costo *', ancho: 12 },
  { campo: 'valorResidual', titulo: 'Valor residual', ancho: 12 },
  { campo: 'vidaUtilMeses', titulo: 'Vida útil (meses)', ancho: 12, nota: 'Vacío = la de la categoría' },
  { campo: 'depreciacionAcumuladaInicial', titulo: 'Depreciación acumulada', ancho: 14, nota: 'Registrada en libros hasta el mes anterior al inicio' },
  { campo: 'observaciones', titulo: 'Observaciones', ancho: 24 },
];

const normalizar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const MAPA_ENCABEZADOS = new Map(COLUMNAS.map((c) => [normalizar(c.titulo.replace('*', '')), c.campo]));

async function generarPlantilla(categorias = []) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Activos');
  ws.columns = COLUMNAS.map((c) => ({ header: c.titulo, key: c.campo, width: c.ancho }));
  ws.getRow(1).eachCell((cell, i) => {
    cell.font = { bold: true, color: { argb: 'FF1E293B' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    const nota = COLUMNAS[i - 1].nota;
    if (nota) cell.note = nota;
  });
  ws.addRow({
    nombre: 'Camioneta Toyota Hilux', categoria: categorias.find((c) => c.depreciable)?.codigo || 'VEH',
    serie: 'PBA-1234', ubicacion: 'Bodega', responsable: 'Logística',
    fechaAdquisicion: '05/01/2024', fechaInicioDepreciacion: '01/01/2026',
    costoAdquisicion: 38500, valorResidual: 3850, vidaUtilMeses: 60, depreciacionAcumuladaInicial: 13860,
  });
  ws.views = [{ state: 'frozen', ySplit: 1 }];

  const hc = wb.addWorksheet('Categorías');
  hc.columns = [
    { header: 'Código', key: 'codigo', width: 12 },
    { header: 'Nombre', key: 'nombre', width: 28 },
    { header: 'Vida útil (años)', key: 'vida', width: 16 },
    { header: 'Se deprecia', key: 'dep', width: 12 },
  ];
  hc.getRow(1).font = { bold: true };
  categorias.forEach((c) => hc.addRow({ codigo: c.codigo, nombre: c.nombre, vida: Number(c.vidaUtilAnios), dep: c.depreciable ? 'Sí' : 'No' }));
  return wb.xlsx.writeBuffer();
}

// Serial de Excel (días desde 1899-12-30) o texto dd/mm/aaaa | aaaa-mm-dd → "aaaa-mm-dd".
function fechaDesdeCelda(valor) {
  if (valor === '' || valor == null) return '';
  if (typeof valor === 'number' && Number.isFinite(valor)) {
    const d = new Date(Math.round((valor - 25569) * 86400000));
    return d.toISOString().slice(0, 10);
  }
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  const s = String(valor).trim();
  let m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return s; // inválida: la validación del alta la rechaza con su mensaje
}

function numeroDesdeCelda(valor) {
  if (valor === '' || valor == null) return '';
  if (typeof valor === 'number') return valor;
  const s = String(valor).trim().replace(/\s|\$/g, '');
  // "1.234,56" → 1234.56 ; "1,234.56" → 1234.56 ; "1234,56" → 1234.56
  const normal = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(normal);
  return Number.isFinite(n) ? n : valor;
}

/**
 * Lee el Excel y devuelve [{ fila, datos }] con los campos del alta. Las
 * filas totalmente vacías se ignoran; `fila` es el número de fila de Excel.
 */
function leerActivosDesdeExcel(buffer) {
  const filas = leerFilasDesdeExcel(buffer);
  const resultado = [];
  filas.forEach((cruda, i) => {
    const datos = {};
    for (const [encabezado, valor] of Object.entries(cruda)) {
      const campo = MAPA_ENCABEZADOS.get(normalizar(String(encabezado).replace('*', '')));
      if (campo) datos[campo] = valor;
    }
    const conValor = Object.values(datos).some((v) => String(v ?? '').trim() !== '');
    if (!conValor) return;
    ['fechaAdquisicion', 'fechaInicioDepreciacion'].forEach((k) => { datos[k] = fechaDesdeCelda(datos[k]); });
    ['costoAdquisicion', 'valorResidual', 'vidaUtilMeses', 'depreciacionAcumuladaInicial'].forEach((k) => { datos[k] = numeroDesdeCelda(datos[k]); });
    ['codigo', 'nombre', 'categoria', 'marca', 'modelo', 'serie', 'ubicacion', 'responsable', 'proveedorNombre', 'numeroFactura', 'observaciones']
      .forEach((k) => { if (datos[k] !== undefined) datos[k] = String(datos[k]).trim(); });
    resultado.push({ fila: i + 2, datos });
  });
  return resultado;
}

module.exports = { COLUMNAS, generarPlantilla, leerActivosDesdeExcel, fechaDesdeCelda, numeroDesdeCelda };
