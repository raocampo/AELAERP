// Nombre legible de un tipo de movimiento de inventario (el backend guarda
// códigos como AJUSTE_POSITIVO o VENTA_FACTURA).
const NOMBRES = {
  ENTRADA: 'Entrada',
  SALIDA: 'Salida',
  AJUSTE_POSITIVO: 'Ajuste +',
  AJUSTE_NEGATIVO: 'Ajuste −',
  VENTA_FACTURA: 'Venta (factura)',
  VENTA_NOTA: 'Venta (nota de venta)',
  ANULACION_FACTURA: 'Anulación de factura',
  ANULACION_NOTA: 'Anulación de nota de venta',
  NOTA_CREDITO: 'Devolución (nota de crédito)',
  COMPRA: 'Compra',
  IMPORTACION: 'Importación Excel',
  BAJA: 'Baja',
  TRANSFERENCIA_SALIDA: 'Transferencia enviada',
  TRANSFERENCIA_OUT: 'Transferencia enviada',
  TRANSFERENCIA_ENTRADA: 'Transferencia recibida',
  TRANSFERENCIA_IN: 'Transferencia recibida',
  REPUESTO: 'Repuesto (servicio técnico)',
  TRADE_IN: 'Canje (trade-in)',
  TRADE_IN_ANULADO: 'Canje anulado',
  REACOND_INICIO: 'Reacondicionamiento',
};

export function nombreMovimiento(tipo) {
  const clave = String(tipo || '').trim().toUpperCase();
  if (NOMBRES[clave]) return NOMBRES[clave];
  if (!clave) return '—';
  const texto = clave.replace(/_/g, ' ').toLowerCase();
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// 'entrada' si el movimiento subió el stock, 'salida' si lo bajó, '' si no cambió.
export function sentidoMovimiento({ stockAnterior, stockNuevo } = {}) {
  const d = Number(stockNuevo || 0) - Number(stockAnterior || 0);
  if (d > 0) return 'entrada';
  if (d < 0) return 'salida';
  return '';
}
