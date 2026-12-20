import { describe, expect, it } from 'vitest';
import {
  fallasComunes, componerTexto, numeroWhatsApp, mensajeWhatsApp, enlaceWhatsAppTexto, combinarFechaHora, sumarDiasISO,
  urlConsultaOrden, identificadoresTexto, mensajeMantenimiento, htmlEtiquetaEquipo, MARCAS_BASE, FORMATOS_ORDEN, formatoOrdenValido,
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

describe('fase 5: orden por WhatsApp, consulta pública y mantenimiento', () => {
  const orden = {
    numero: 1, codigoConsulta: 'SJSYGQ9DGE', fallaReportada: 'No enciende', presupuesto: 17, recibidoEn: '2026-12-18T23:06:00Z',
    cliente: { razonSocial: 'JHON ELIZALDE' }, empresa: { nombreComercial: 'Taller X' },
    equipo: { marca: 'Dell', modelo: '1234', identificadores: { interno: 'SS-ABCD2345' }, tipo: { nombre: 'Computadoras' } },
    urlConsulta: 'https://app.aela.ec/estado-orden/SJSYGQ9DGE',
  };
  it('orden de ingreso completa con el enlace de consulta', () => {
    const t = mensajeWhatsApp(orden, 'recibido');
    expect(t).toContain('Orden de servicio N.° 000000001');
    expect(t).toContain('Código interno (sin serie): SS-ABCD2345');
    expect(t).toContain('Valor estimado: $17.00');
    expect(t).toContain('https://app.aela.ec/estado-orden/SJSYGQ9DGE');
    expect(mensajeWhatsApp(orden, 'listo')).toContain('Estado de su orden: https://app.aela.ec/estado-orden/SJSYGQ9DGE');
    expect(mensajeWhatsApp({ ...orden, urlConsulta: '' }, 'listo')).not.toContain('estado-orden');
  });
  it('recordatorio de mantenimiento preventivo', () => {
    const t = mensajeMantenimiento({ cliente: { razonSocial: 'ANA LOPEZ' }, marca: 'HP', modelo: 'Pavilion', proximoMantenimiento: '2020-01-01T12:00:00Z' }, 'Taller X');
    expect(t).toContain('Hola ANA, le saluda Taller X.');
    expect(t).toContain('ya le corresponde');
  });
  it('enlace de consulta con y sin slug del tenant', () => {
    expect(urlConsultaOrden('ABC123', 'https://x.ec', '')).toBe('https://x.ec/estado-orden/ABC123');
    expect(urlConsultaOrden('ABC123', 'https://x.ec', 'mi-taller')).toBe('https://x.ec/estado-orden/mi-taller/ABC123');
    expect(urlConsultaOrden('', 'https://x.ec', '')).toBe('');
  });
  it('equipo sin serie muestra el código interno', () => {
    expect(identificadoresTexto({ identificadores: { interno: 'SS-ZZ' } })).toBe('Código interno (sin serie): SS-ZZ');
  });
});

describe('etiqueta adhesiva, marca Clon y equipo sin el tipo (2026-12-19)', () => {
  it('la etiqueta lleva el código, su código de barras y el tamaño de página', () => {
    const html = htmlEtiquetaEquipo({ codigo: 'SS-ABCD2345', empresa: 'Taller X', lineas: ['Orden N.° 3', 'JUAN'] }, { tamano: '50x25', copias: 2 });
    expect(html).toContain('size: 50mm 25mm');
    expect(html.match(/class="et"/g)).toHaveLength(2);
    expect(html).toContain('<svg');
    expect(html).toContain('SS-ABCD2345');
    // En 50 × 25 mm solo cabe una línea de detalle.
    expect(html).toContain('Orden N.° 3');
    expect(html).not.toContain('>JUAN<');
  });
  it('la marca Clon está en la lista', () => {
    expect(MARCAS_BASE.some((m) => m.startsWith('Clon'))).toBe(true);
  });
  it('el WhatsApp de la orden muestra solo marca y modelo', () => {
    const orden = {
      numero: 2, codigoConsulta: 'X', fallaReportada: 'x', cliente: { razonSocial: 'ANA' }, empresa: {},
      equipo: { marca: 'Dell', modelo: '1234', identificadores: { serie: '123' }, tipo: { nombre: 'Computadoras y laptops' } },
    };
    const t = mensajeWhatsApp(orden, 'recibido');
    expect(t).toContain('• Equipo: Dell 1234');
    expect(t).not.toContain('Computadoras y laptops');
  });
});

describe('formato de la orden impresa (2026-12-20)', () => {
  it('acepta los tres formatos y cae en A4 con cualquier otro valor', () => {
    expect(Object.keys(FORMATOS_ORDEN)).toEqual(['A4_MEDIA', 'A5', 'A5_DOBLE']);
    expect(formatoOrdenValido('A5_DOBLE')).toBe('A5_DOBLE');
    expect(formatoOrdenValido('A5')).toBe('A5');
    expect(formatoOrdenValido(null)).toBe('A4_MEDIA');
    expect(formatoOrdenValido('toString')).toBe('A4_MEDIA');
  });
});

describe('presupuesto detallado (2026-12-20)', () => {
  it('detalla ítems, IVA, anticipo y lo que está por confirmar', async () => {
    const { textoPresupuesto, lineasPresupuesto } = await import('./equiposUtils');
    const orden = {
      numero: 5, diagnostico: 'Pantalla rota', anticipos: { saldo: 20 },
      items: [
        { tipo: 'MANO_OBRA', descripcion: 'Servicio', cantidad: 1, precioUnitario: 20, ivaPorcentaje: 15 },
        { tipo: 'REPUESTO', descripcion: 'Pantalla', cantidad: 2, precioUnitario: 50, ivaPorcentaje: 15, porCotizar: true },
      ],
    };
    const p = lineasPresupuesto(orden);
    expect([p.subtotal, p.iva, p.total, p.saldo, p.hayPorCotizar]).toEqual([120, 18, 138, 118, true]);
    const t = textoPresupuesto(orden);
    expect(t).toContain('• Pantalla × 2: $100.00 (*)');
    expect(t).toContain('TOTAL: $138.00');
    expect(t).toContain('saldo a pagar: $118.00');
    expect(t).toContain('Precio por confirmar');
    expect(textoPresupuesto({ numero: 1, presupuesto: 30, items: [] })).toContain('Presupuesto: $30.00');
  });
});
