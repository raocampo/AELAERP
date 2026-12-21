import { describe, expect, it } from 'vitest';
import { etiquetaAccion, etiquetaCampo, etiquetaModulo, resumenDetalle, valorTexto } from './auditoriaUtils';
import { tienePermiso } from '../../utils/roles';

describe('auditoría: textos', () => {
  it('acciones y módulos legibles, también los registros anteriores en inglés', () => {
    expect(etiquetaAccion('ANULAR')).toBe('Anuló');
    expect(etiquetaAccion('UPDATE')).toBe('Editó');
    expect(etiquetaAccion('LOGIN_FALLIDO')).toBe('Ingreso fallido');
    expect(etiquetaAccion('ALGO_NUEVO')).toBe('Algo nuevo');
    expect(etiquetaModulo('notas-venta')).toBe('Notas de venta');
    expect(etiquetaModulo('configuracion_sistema')).toBe('Configuración del sistema');
    expect(etiquetaModulo('otro-modulo')).toBe('Otro modulo');
    expect(etiquetaCampo('precioUnitario')).toBe('Precio unitario');
    expect(valorTexto(false)).toBe('No');
    expect(valorTexto(null)).toBe('—');
  });

  it('resumen: cambio de precio, ingreso fallido y cuerpo', () => {
    expect(resumenDetalle({
      datosAntes: { precioUnitario: '1.50', nombre: 'A' },
      datosNuevos: { cambios: { precioUnitario: '1.75', nombre: 'B' } },
    })).toBe('Precio unitario: 1.50 → 1.75 (+1 campo)');
    expect(resumenDetalle({ accion: 'LOGIN_FALLIDO', datosNuevos: { usuario: 'ana', motivo: 'Contraseña incorrecta' } }))
      .toBe('ana — Contraseña incorrecta');
    expect(resumenDetalle({ datosNuevos: { ruta: 'POST /api/clientes', cuerpo: { nombre: 'Juan', email: 'x' } } })).toBe('Juan');
  });

  it('solo administrador y contador ven la auditoría', () => {
    expect(tienePermiso('admin', 'auditoria.ver')).toBe(true);
    expect(tienePermiso('contador', 'auditoria.ver')).toBe(true);
    expect(tienePermiso('supervisor', 'auditoria.ver')).toBe(false);
    expect(tienePermiso('cajero', 'auditoria.ver')).toBe(false);
  });
});
