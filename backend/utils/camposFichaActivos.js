// Campos de ficha técnica sugeridos para las categorías predeterminadas de
// Activos Fijos (por código de categoría). Los usa crearCategoriasPredeterminadas
// y se pueden editar por empresa en la categoría.
const CAMPOS_FICHA_PREDETERMINADOS = {
  COMP: [
    { clave: 'tipoEquipo', etiqueta: 'Tipo de equipo', tipo: 'lista', opciones: ['Escritorio', 'Portátil', 'Todo en uno', 'Servidor', 'Impresora', 'Monitor', 'Otro'] },
    { clave: 'procesador', etiqueta: 'Procesador', tipo: 'texto' },
    { clave: 'memoriaRam', etiqueta: 'Memoria RAM', tipo: 'texto' },
    { clave: 'almacenamiento', etiqueta: 'Almacenamiento', tipo: 'texto' },
    { clave: 'sistemaOperativo', etiqueta: 'Sistema operativo', tipo: 'texto' },
    { clave: 'direccionIp', etiqueta: 'Dirección IP', tipo: 'texto' },
  ],
  VEH: [
    { clave: 'placa', etiqueta: 'Placa', tipo: 'texto' },
    { clave: 'anioModelo', etiqueta: 'Año modelo', tipo: 'numero' },
    { clave: 'motor', etiqueta: 'N° de motor', tipo: 'texto' },
    { clave: 'chasis', etiqueta: 'N° de chasis', tipo: 'texto' },
    { clave: 'color', etiqueta: 'Color', tipo: 'texto' },
    { clave: 'combustible', etiqueta: 'Combustible', tipo: 'lista', opciones: ['Gasolina', 'Diésel', 'Eléctrico', 'Híbrido', 'GLP'] },
    { clave: 'kilometraje', etiqueta: 'Kilometraje', tipo: 'numero' },
    { clave: 'matriculaHasta', etiqueta: 'Matrícula vigente hasta', tipo: 'fecha' },
  ],
  MAQ: [
    { clave: 'potencia', etiqueta: 'Potencia (kW / HP)', tipo: 'texto' },
    { clave: 'voltaje', etiqueta: 'Voltaje / alimentación', tipo: 'texto' },
    { clave: 'energia', etiqueta: 'Fuente de energía', tipo: 'lista', opciones: ['Eléctrica', 'Diésel', 'Gasolina', 'Gas', 'Manual'] },
    { clave: 'horometro', etiqueta: 'Horas de uso (horómetro)', tipo: 'numero' },
    { clave: 'capacidad', etiqueta: 'Capacidad', tipo: 'texto' },
  ],
  MUEB: [
    { clave: 'material', etiqueta: 'Material', tipo: 'lista', opciones: ['Madera', 'Melamínico', 'Metal', 'Acero inoxidable', 'Plástico', 'Vidrio', 'Tapizado', 'Mixto'] },
    { clave: 'color', etiqueta: 'Color', tipo: 'texto' },
    { clave: 'dimensiones', etiqueta: 'Dimensiones (cm)', tipo: 'texto' },
  ],
  EDIF: [
    { clave: 'direccion', etiqueta: 'Dirección', tipo: 'texto' },
    { clave: 'areaConstruccion', etiqueta: 'Área de construcción (m²)', tipo: 'numero' },
    { clave: 'claveCatastral', etiqueta: 'Clave catastral', tipo: 'texto' },
    { clave: 'pisos', etiqueta: 'Número de pisos', tipo: 'numero' },
  ],
  TERR: [
    { clave: 'direccion', etiqueta: 'Dirección', tipo: 'texto' },
    { clave: 'areaTerreno', etiqueta: 'Área del terreno (m²)', tipo: 'numero' },
    { clave: 'claveCatastral', etiqueta: 'Clave catastral', tipo: 'texto' },
    { clave: 'escritura', etiqueta: 'Escritura / inscripción', tipo: 'texto' },
  ],
};


module.exports = { CAMPOS_FICHA_PREDETERMINADOS };
