/**
 * Formas de pago de la app (2026-12-22), iguales a las del POS web
 * (frontend/src/components/POS/PuntoVenta.jsx) y con la misma clasificación
 * que el servidor (backend/utils/formasPago.js):
 *
 * • Apps financieras de los bancos (De Una, Ahorita u otra): factura con
 *   código SRI 17 y `uid: 'APP'`; nota de venta «Aplicaciones (Ahorita/De Una)».
 * • Transferencia, tarjeta y app piden la cuenta bancaria donde entra el
 *   dinero: el servidor la exige (rechazaba los cobros con tarjeta de la app)
 *   y registra el movimiento en Bancos. Antes «Aplicaciones» de la app se
 *   contaba como efectivo de la caja.
 * • El código de la transacción (o el N° de comprobante) va en `referencia`.
 */
export interface FormaPago {
  value: string;
  /** Código SRI (solo facturas). */
  sri?: string;
  label: string;
}

export const FORMAS_FACTURA: FormaPago[] = [
  { value: '01', sri: '01', label: 'Efectivo' },
  { value: 'APP', sri: '17', label: 'App financiera' },
  { value: 'TRF', sri: '20', label: 'Transferencia' },
  { value: '16', sri: '16', label: 'Tarjeta débito' },
  { value: '19', sri: '19', label: 'Tarjeta crédito' },
  { value: 'CHQ', sri: '20', label: 'Cheque' },
];

/** El valor es el que guarda la nota de venta (igual que la web). */
export const FORMAS_NOTA: FormaPago[] = [
  { value: 'Efectivo', label: 'Efectivo' },
  { value: 'Aplicaciones (Ahorita/De Una)', label: 'App financiera' },
  { value: 'Transferencia', label: 'Transferencia' },
  { value: 'Tarjeta débito', label: 'Tarjeta débito' },
  { value: 'Tarjeta crédito', label: 'Tarjeta crédito' },
  { value: 'Cheque', label: 'Cheque' },
];

export const APPS_FINANCIERAS = [
  { value: 'De Una', label: 'De Una (Banco Pichincha)' },
  { value: 'Ahorita', label: 'Ahorita (Banco de Loja)' },
  { value: 'Otra', label: 'Otra app' },
];

export type Categoria = 'EFECTIVO' | 'APP' | 'TRANSFERENCIA' | 'TARJETA' | 'CHEQUE' | 'OTRO';

export function categoriaFormaPago(valor: string): Categoria {
  const v = String(valor || '').trim().toLowerCase();
  if (['app', '17', 'app móvil', 'aplicaciones (ahorita/de una)'].includes(v)) return 'APP';
  if (['trf', 'transferencia'].includes(v)) return 'TRANSFERENCIA';
  if (['16', '19', 'tarjeta débito', 'tarjeta crédito', 'tarjeta'].includes(v)) return 'TARJETA';
  if (['chq', 'cheque'].includes(v)) return 'CHEQUE';
  if (v === '20') return 'OTRO';
  return 'EFECTIVO';
}

/** Igual que el servidor: estas formas necesitan la cuenta bancaria. */
export function requiereBanco(valor: string): boolean {
  return ['APP', 'TRANSFERENCIA', 'TARJETA'].includes(categoriaFormaPago(valor));
}

export function pideReferencia(valor: string): boolean {
  return ['APP', 'TRANSFERENCIA', 'CHEQUE'].includes(categoriaFormaPago(valor));
}

export interface LineaPago {
  formaPago: string;
  monto: string;
  /** App financiera elegida (De Una, Ahorita, Otra). */
  app?: string;
  /** Nombre de la app cuando es «Otra». */
  otraApp?: string;
  /** Código de la transacción o N° de comprobante/cheque. */
  referencia?: string;
  bancoId?: number | null;
}

export function lineaNueva(tipo: 'factura' | 'nota_venta', monto = ''): LineaPago {
  return { formaPago: tipo === 'factura' ? '01' : 'Efectivo', monto, app: 'De Una', otraApp: '', referencia: '', bancoId: null };
}

/** Texto que se guarda como referencia: «De Una 123456» o el N° escrito. */
export function referenciaDeLinea(l: LineaPago): string | undefined {
  const codigo = String(l.referencia || '').trim();
  if (categoriaFormaPago(l.formaPago) === 'APP') {
    const app = l.app === 'Otra' ? String(l.otraApp || '').trim() || 'App' : (l.app || 'App');
    return `${app}${codigo ? ` ${codigo}` : ''}`;
  }
  return codigo || undefined;
}

/** Mensaje para el usuario si falta algo; null si las líneas están completas. */
export function validarLineas(lineas: LineaPago[]): string | null {
  for (const l of lineas) {
    if (!(parseFloat(l.monto) > 0)) return 'Cada forma de pago necesita un monto mayor a cero';
    if (requiereBanco(l.formaPago) && !l.bancoId) {
      return 'Elija la cuenta bancaria donde entra el pago (app, transferencia o tarjeta).';
    }
    if (categoriaFormaPago(l.formaPago) === 'APP' && l.app === 'Otra' && !String(l.otraApp || '').trim()) {
      return 'Escriba el nombre de la app con la que pagó el cliente.';
    }
  }
  return null;
}

/** pagos[] de POST /facturas. */
export function pagosFactura(lineas: LineaPago[]) {
  return lineas.map((l) => {
    const forma = FORMAS_FACTURA.find((f) => f.value === l.formaPago);
    const referencia = referenciaDeLinea(l);
    return {
      formaPago: forma?.sri || l.formaPago,
      uid: l.formaPago,
      total: Number(l.monto) || 0,
      plazo: 0,
      unidadTiempo: 'dias',
      ...(referencia && { referencia }),
      ...(l.bancoId && { bancoId: l.bancoId }),
    };
  });
}

/** formaPago / pagos / bancoId / referencia de POST /notas-venta. */
export function pagosNota(lineas: LineaPago[]) {
  if (lineas.length === 1) {
    const l = lineas[0];
    return {
      formaPago: l.formaPago,
      bancoId: l.bancoId || undefined,
      referencia: referenciaDeLinea(l),
    };
  }
  return {
    formaPago: 'Mixto',
    pagos: lineas.map((l) => ({
      formaPago: l.formaPago,
      total: Number(l.monto) || 0,
      bancoId: l.bancoId || undefined,
      referencia: referenciaDeLinea(l),
    })),
  };
}
