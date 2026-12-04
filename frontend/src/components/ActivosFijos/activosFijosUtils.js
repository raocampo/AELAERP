// Utilidades compartidas del módulo de Activos Fijos.
import { useState, useEffect } from 'react';
import api from '../../services/api';

// ─── Utilidades ──────────────────────────────────────────────────────────────
export function formatMoney(v) {
  return Number(v || 0).toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Las fechas "solo fecha" llegan como medianoche UTC: se muestran en UTC para
// no correrse un día en Ecuador (UTC-5).
export function formatFecha(d) {
  if (!d) return '';
  return new Date(d).toLocaleDateString('es-EC', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' });
}

export function fechaInput(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

export const MESES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
export function formatPeriodo(p) {
  if (!p) return '';
  const [a, m] = p.split('-');
  return `${MESES[Number(m) - 1]} ${a}`;
}

export function periodoActual() {
  const hoy = new Date();
  return `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
}

export function mensajeError(err, porDefecto) {
  return err?.response?.data?.mensaje || porDefecto;
}

export const ESTADO_LABEL = { ACTIVO: 'Activo', DEPRECIADO: 'Depreciado', BAJA: 'De baja', VENDIDO: 'Vendido' };
export const ORIGEN_LABEL = {
  ADQUISICION: 'Adquisición nueva',
  COMPRA_REGISTRADA: 'Compra ya registrada en AELA',
  SALDO_INICIAL: 'Saldo inicial (activo existente)',
};
export const ESTADO_DEP_LABEL = {
  PENDIENTE_ANTERIOR: 'Falta depreciar un mes anterior',
  NO_INICIA: 'Aún no inicia su depreciación',
  YA_REGISTRADO: 'Ya registrado',
  TOTALMENTE_DEPRECIADO: 'Totalmente depreciado',
};

// ─── Datos compartidos ───────────────────────────────────────────────────────
export function useCuentasMovimiento() {
  const [cuentas, setCuentas] = useState([]);
  useEffect(() => {
    api.get('/contabilidad/plan-cuentas', { params: { activo: true, soloMovimiento: true } })
      .then((r) => setCuentas((r.data?.data?.flat || []).filter((c) => c.aceptaMovimiento && c.activo !== false)))
      .catch(() => {});
  }, []);
  return cuentas;
}

// Abre un PDF del backend en otra pestaña (con el token del usuario).
export async function abrirPdf(url, onError) {
  try {
    const r = await api.get(url, { responseType: 'blob' });
    const objectUrl = URL.createObjectURL(new Blob([r.data], { type: 'application/pdf' }));
    window.open(objectUrl, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
  } catch {
    onError('No se pudo generar el PDF');
  }
}

// Descarga un archivo del backend (Excel, etc.) con el token del usuario.
export async function descargarArchivo(url, nombre, onError, params) {
  try {
    const r = await api.get(url, { params, responseType: 'blob' });
    const objectUrl = URL.createObjectURL(new Blob([r.data]));
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = nombre;
    a.click();
    URL.revokeObjectURL(objectUrl);
  } catch {
    onError('No se pudo descargar el archivo');
  }
}

// ─── Ficha técnica, mantenimiento y toma física ──────────────────────────────
export const CONDICION_LABEL = { NUEVO: 'Nuevo', BUENO: 'Bueno', REGULAR: 'Regular', MALO: 'Malo', INSERVIBLE: 'Inservible' };
export const TIPO_MT_LABEL = { PREVENTIVO: 'Preventivo', CORRECTIVO: 'Correctivo', INSPECCION: 'Inspección' };
export const ESTADO_MT_LABEL = { PROGRAMADO: 'Programado', EN_PROCESO: 'En proceso', COMPLETADO: 'Completado', CANCELADO: 'Cancelado' };
export const RESULTADO_MT_LABEL = { OK: 'Operativo', OBSERVADO: 'Con observaciones', REPARADO: 'Reparado', FUERA_DE_SERVICIO: 'Fuera de servicio' };
export const RESULTADO_TOMA_LABEL = {
  PENDIENTE: 'Pendiente', ENCONTRADO: 'Encontrado', OTRA_UBICACION: 'En otra ubicación', NO_ENCONTRADO: 'No encontrado',
};
export const TIPOS_CAMPO_FICHA = { texto: 'Texto', numero: 'Número', fecha: 'Fecha', lista: 'Lista de opciones' };

// Fecha de hoy (AAAA-MM-DD) en la zona horaria local.
export function hoyInput() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Valor legible de un campo de la ficha técnica.
export function valorCampoFicha(campo, valor) {
  if (valor === undefined || valor === null || valor === '') return '—';
  if (campo.tipo === 'fecha') return formatFecha(valor);
  if (campo.tipo === 'numero') {
    const n = Number(valor);
    // Años y cantidades pequeñas sin separador de miles (2024, no 2.024).
    return Number.isInteger(n) && Math.abs(n) < 10000 ? String(n) : n.toLocaleString('es-EC');
  }
  return String(valor);
}
