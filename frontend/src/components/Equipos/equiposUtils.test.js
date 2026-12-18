import { describe, expect, it } from 'vitest';
import {
  fallasComunes, componerTexto, numeroWhatsApp, mensajeWhatsApp, enlaceWhatsAppTexto, combinarFechaHora, sumarDiasISO,
} from './equiposUtils';

describe('recepción del taller', () => {
  it('mantenimiento solo ofrece preventivo y correctivo', () => {
    expect(fallasComunes('MANTENIMIENTO', 'celulares')).toEqual(['Preventivo', 'Correctivo']);
  });
  it('las fallas dependen del tipo de equipo y del tipo de trabajo', () => {
    expect(fallasComunes('REPARACION', 'celulares')).toContain('No tiene señal');
    expect(fallasComunes('REPARACION', 'computadoras')).toContain('No da video');
    expect(fallasComunes('GARANTIA', 'celulares')).toContain('Falla de fábrica');
    expect(fallasComunes('REPARACION', 'desconocido')).toEqual(fallasComunes('REPARACION', 'generico'));
  });
  it('compone el texto con las opciones y las observaciones', () => {
    expect(componerTexto(['No enciende', 'No carga'], 'Se cayó al agua')).toBe('No enciende, No carga. Se cayó al agua');
    expect(componerTexto(['Preventivo'], '', 'Mantenimiento ')).toBe('Mantenimiento Preventivo');
    expect(componerTexto([], '  solo texto ')).toBe('solo texto');
  });
  it('fecha y hora local a ISO', () => {
    expect(combinarFechaHora('', '10:00')).toBeNull();
    const iso = combinarFechaHora('2026-12-18', '15:30');
    const d = new Date(iso);
    expect(d.getHours()).toBe(15);
    expect(d.getMinutes()).toBe(30);
    expect(sumarDiasISO(7, new Date(2026, 11, 28, 10))).toBe('2027-01-04');
  });
});

describe('WhatsApp', () => {
  it('número de Ecuador en formato internacional', () => {
    expect(numeroWhatsApp('099 109-1622')).toBe('593991091622');
    expect(numeroWhatsApp('593991091622')).toBe('593991091622');
    expect(numeroWhatsApp('991091622')).toBe('593991091622');
    expect(numeroWhatsApp('')).toBe('');
    expect(enlaceWhatsAppTexto('', 'hola')).toBeNull();
  });
  it('mensaje de hallazgo con lo encontrado', () => {
    const orden = { numero: 12, cliente: { razonSocial: 'JUAN PEREZ', telefono: '0991091622' }, equipo: { marca: 'Samsung', modelo: 'A15' }, empresa: { nombreComercial: 'Sisconet' } };
    const t = mensajeWhatsApp(orden, 'hallazgo', 'humedad en la placa');
    expect(t).toContain('Hola JUAN, le saluda Sisconet.');
    expect(t).toContain('humedad en la placa');
    expect(enlaceWhatsAppTexto(orden.cliente.telefono, t)).toMatch(/^https:\/\/wa\.me\/593991091622\?text=/);
  });
});
