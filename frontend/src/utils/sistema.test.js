import { describe, expect, it } from 'vitest';
import {
  CAPACIDADES_PLAN,
  capacidadesPlan,
  construirSistemaFallback,
  crearEmpresaFallback,
  normalizarModoOperacion,
  normalizarTipoSistema,
  obtenerModulosHabilitados,
  obtenerPlanLabel,
  planBloqueadoPorRequisito,
  moduloDeshabilitadoPorConfiguracion,
  resolverEstadoSistema,
  ocultoPorNegocioPopular,
  ocultoEnPlanBasico,
} from './sistema';

describe('sistema utils', () => {
  it('normaliza plan, modo y etiquetas con compatibilidad legacy', () => {
    expect(normalizarTipoSistema('full')).toBe('pro');
    expect(normalizarTipoSistema('medium')).toBe('medium');
    expect(normalizarTipoSistema('otra-cosa')).toBe('lite');
    expect(normalizarModoOperacion('multi')).toBe('multiempresa');
    expect(normalizarModoOperacion('otro')).toBe('monoempresa');
    expect(obtenerPlanLabel('full')).toBe('Pro');
  });

  it('devuelve las capacidades correctas por plan', () => {
    expect(capacidadesPlan('lite')).toEqual(CAPACIDADES_PLAN.lite);
    expect(capacidadesPlan('medium').comprasHabilitadas).toBe(true);
    expect(capacidadesPlan('pro').retencionesHabilitadas).toBe(true);
  });

  it('construye fallbacks de empresa y sistema de manera consistente', () => {
    expect(crearEmpresaFallback('medium')).toEqual({
      plan: 'medium',
      factAnualesMax: null,
      maxUsuarios: 3,
    });

    expect(construirSistemaFallback({ plan: 'lite' }, {
      edition: 'full',
      modoOperacion: 'multi',
    })).toMatchObject({
      tipoSistema: 'lite',
      modoOperacion: 'multiempresa',
      documentoPosDefault: 'nota_venta',
      comprasHabilitadas: true,
      retencionesHabilitadas: false,
    });
  });

  it('resuelve flags de estado y módulos habilitados', () => {
    const estado = resolverEstadoSistema({
      sistema: { tipoSistema: 'medium', modoOperacion: 'multiempresa' },
      empresa: { plan: 'lite' },
      edition: 'full',
      modoOperacion: 'monoempresa',
    });

    expect(estado.esMedium).toBe(true);
    expect(estado.esLite).toBe(false);
    expect(estado.modoMulti).toBe(true);
    expect(estado.planLabel).toBe('Medium');

    expect(obtenerModulosHabilitados({
      comprasHabilitadas: true,
      retencionesHabilitadas: false,
      cajaDiariaHabilitada: true,
    })).toMatchObject({
      compras: true,
      retenciones: false,
      caja: true,
    });
  });

  it('evalúa bloqueo por plan y deshabilitación por configuración', () => {
    expect(planBloqueadoPorRequisito('medium', { esLite: true, esMedium: false })).toBe(true);
    expect(planBloqueadoPorRequisito('pro', { esLite: false, esMedium: true })).toBe(true);
    expect(planBloqueadoPorRequisito('pro', { esLite: false, esMedium: false })).toBe(false);

    expect(moduloDeshabilitadoPorConfiguracion(
      { modulo: 'retencionesHabilitadas' },
      { retencionesHabilitadas: false }
    )).toBe(true);
    expect(moduloDeshabilitadoPorConfiguracion(
      { modulo: 'comprasHabilitadas' },
      { comprasHabilitadas: true }
    )).toBe(false);
  });

  it('Negocio Popular con facturas anteriores conserva la lista, pero no la emisión', () => {
    const sistema = { negocioPopular: true, tieneFacturas: true };
    expect(ocultoPorNegocioPopular('/facturas', sistema)).toBe(false);
    expect(ocultoPorNegocioPopular('/facturas/nueva', sistema)).toBe(true);
    expect(ocultoPorNegocioPopular('/facturas/importar-historicas', sistema)).toBe(true);
  });

  it('oculta rutas de régimen general para Negocio Popular, sin tocar el resto', () => {
    const sistemaPopular = { negocioPopular: true };
    const sistemaGeneral = { negocioPopular: false };

    // Restringidas: facturación electrónica, retenciones, ATS, declaraciones.
    expect(ocultoPorNegocioPopular('/facturas', sistemaPopular)).toBe(true);
    expect(ocultoPorNegocioPopular('/facturas/nueva', sistemaPopular)).toBe(true);
    expect(ocultoPorNegocioPopular('/notas-debito', sistemaPopular)).toBe(true);
    expect(ocultoPorNegocioPopular('/retenciones', sistemaPopular)).toBe(true);
    expect(ocultoPorNegocioPopular('/ats', sistemaPopular)).toBe(true);
    expect(ocultoPorNegocioPopular('/declaraciones', sistemaPopular)).toBe(true);

    // No restringidas: nota de venta, compras, inventario, bancos (aunque
    // el path tenga query string, ej. /bancos?tab=debito).
    expect(ocultoPorNegocioPopular('/notas-venta', sistemaPopular)).toBe(false);
    expect(ocultoPorNegocioPopular('/compras', sistemaPopular)).toBe(false);
    expect(ocultoPorNegocioPopular('/liquidaciones', sistemaPopular)).toBe(false);
    expect(ocultoPorNegocioPopular('/bancos?tab=debito', sistemaPopular)).toBe(false);

    // Régimen general: nada se oculta por este motivo.
    expect(ocultoPorNegocioPopular('/facturas', sistemaGeneral)).toBe(false);
    expect(ocultoPorNegocioPopular('/facturas', null)).toBe(false);
  });
});

describe('control tributario en el menú', () => {
  it('se oculta en el plan básico y en Negocio Popular, no en los combos', () => {
    expect(ocultoEnPlanBasico('/control-tributario', { planBasico: true })).toBe(true);
    expect(ocultoEnPlanBasico('/control-tributario', { planBasico: false })).toBe(false);
    expect(ocultoPorNegocioPopular('/control-tributario', { negocioPopular: true })).toBe(true);
  });
});
