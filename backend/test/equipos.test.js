// Módulo Equipos y Servicio Técnico (utils/equipos.js, routes/equipos.js,
// routes/servicioTecnico.js). BD simulada en memoria y sesión simulada: no
// se toca ninguna base real ni el SRI.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

process.env.DB_ENCRYPT_KEY = process.env.DB_ENCRYPT_KEY || 'a'.repeat(64);

// ─── Prisma falso en memoria ────────────────────────────────────────────────
const tablas = {};
const secuencias = {};
const RELACIONES = {
  equipo: ['equipos', 'equipoId'],
  cliente: ['clientes', 'clienteId'],
  tipo: ['equipos_tipos', 'equipoTipoId'],
};
const HIJOS = {
  idents: ['equipos_identificadores', 'equipoId'],
  eventos: ['equipos_eventos', 'equipoId'],
  ordenes: ['ordenes_servicio', 'equipoId'],
};

function coincide(fila, where = {}) {
  for (const [k, v] of Object.entries(where)) {
    if (k === 'OR') { if (!v.some((w) => coincide(fila, w))) return false; continue; }
    if (k === 'NOT') { if (coincide(fila, v)) return false; continue; }
    if (RELACIONES[k]) {
      const [t, fk] = RELACIONES[k];
      const rel = (tablas[t] || []).find((r) => r.id === fila[fk]);
      if (!rel || !coincide(rel, v)) return false;
      continue;
    }
    const val = fila[k];
    if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v && !v.in.includes(val)) return false;
      if ('notIn' in v && v.notIn.includes(val)) return false;
      if ('not' in v && val === v.not) return false;
      if ('lt' in v && !(val < v.lt)) return false;
      if ('contains' in v && !String(val ?? '').toLowerCase().includes(String(v.contains).toLowerCase())) return false;
    } else if (val !== v && !(v === null && val === undefined)) return false;
  }
  return true;
}

function ordenar(lista, orderBy) {
  if (!orderBy) return lista;
  const criterios = (Array.isArray(orderBy) ? orderBy : [orderBy]).map((o) => Object.entries(o)[0]);
  return [...lista].sort((a, b) => {
    for (const [campo, dir] of criterios) {
      const c = a[campo] > b[campo] ? 1 : a[campo] < b[campo] ? -1 : 0;
      if (c) return dir === 'desc' ? -c : c;
    }
    return 0;
  });
}

function incluir(fila, include) {
  if (!fila) return fila;
  if (!include) return { ...fila }; // copia, como Prisma
  const out = { ...fila };
  for (const k of Object.keys(include)) {
    if (RELACIONES[k]) {
      const [t, fk] = RELACIONES[k];
      out[k] = (tablas[t] || []).find((r) => r.id === fila[fk]) || null;
      if (out[k] && include[k]?.select?.tipo) out[k] = incluir(out[k], { tipo: true });
    } else if (HIJOS[k]) {
      const [t, fk] = HIJOS[k];
      out[k] = ordenar((tablas[t] || []).filter((r) => r[fk] === fila.id), include[k]?.orderBy);
    }
  }
  return out;
}

function modelo(nombre) {
  tablas[nombre] = tablas[nombre] || [];
  const filas = () => tablas[nombre];
  return {
    findFirst: async ({ where, include, orderBy } = {}) => incluir(ordenar(filas().filter((f) => coincide(f, where)), orderBy)[0] || null, include),
    findUnique: async ({ where }) => filas().find((f) => coincide(f, where)) || null,
    findMany: async ({ where, include, orderBy, take } = {}) => ordenar(filas().filter((f) => coincide(f, where)), orderBy)
      .slice(0, take || undefined).map((f) => incluir(f, include)),
    count: async ({ where } = {}) => filas().filter((f) => coincide(f, where)).length,
    create: async ({ data }) => {
      secuencias[nombre] = (secuencias[nombre] || 0) + 1;
      const fila = { id: secuencias[nombre], createdAt: new Date(), updatedAt: new Date(), ...(nombre === 'equipos_eventos' ? { fecha: new Date() } : {}), ...data };
      if (nombre === 'equipos_identificadores' || nombre === 'ordenes_servicio') {
        const claves = nombre === 'ordenes_servicio' ? ['empresaId', 'numero'] : ['empresaId', 'valor'];
        if (filas().some((f) => claves.every((c) => f[c] === fila[c]))) {
          const e = new Error('unique'); e.code = 'P2002'; throw e;
        }
      }
      filas().push(fila);
      return fila;
    },
    createMany: async ({ data }) => { for (const d of data) await modelo(nombre).create({ data: d }); return { count: data.length }; },
    update: async ({ where, data, include }) => {
      const fila = filas().find((f) => f.id === where.id);
      Object.assign(fila, data, { updatedAt: new Date() });
      return incluir(fila, include);
    },
    deleteMany: async ({ where }) => { tablas[nombre] = filas().filter((f) => !coincide(f, where)); return {}; },
    groupBy: async ({ by, where }) => {
      const grupos = {};
      for (const f of filas().filter((x) => coincide(x, where))) {
        const k = f[by[0]];
        grupos[k] = grupos[k] || { [by[0]]: k, _count: { _all: 0 } };
        grupos[k]._count._all++;
      }
      return Object.values(grupos);
    },
  };
}

const prismaFalso = {};
for (const t of ['clientes', 'equipos_tipos', 'equipos', 'equipos_identificadores', 'equipos_eventos',
  'ordenes_servicio', 'usuarios', 'empresas', 'facturas', 'notas_venta', 'productos_servicios']) {
  prismaFalso[t] = modelo(t);
}
prismaFalso.$transaction = async (fn) => fn(prismaFalso);

function stub(rel, exportsObj) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}

let moduloActivo = true;
let opcionesModulo = {};
stub('config/prisma', prismaFalso);
const { tienePermiso } = require('../utils/roles');
stub('middleware/auth', {
  proteger: (req, _res, next) => {
    req.usuario = { id: 1, rol: req.headers['x-rol'] || 'admin', permisosExtra: [] };
    req.empresa = { id: 1 };
    next();
  },
  autorizarPermiso: (permiso) => (req, res, next) => {
    const lista = Array.isArray(permiso) ? permiso : [permiso];
    if (!lista.some((p) => tienePermiso(req.usuario.rol, p))) return res.status(403).json({ success: false, mensaje: 'Sin permiso' });
    next();
  },
});
stub('middleware/modulos', {
  requiereModulo: (campo) => (req, res, next) => {
    if (campo !== 'equiposHabilitado' || !moduloActivo) return res.status(403).json({ success: false, mensaje: 'Módulo deshabilitado' });
    req.configuracionSistema = { equiposHabilitado: true, equiposOpciones: { ...require('../utils/equiposOpciones').normalizarOpcionesEquipos(opcionesModulo) } };
    next();
  },
});

const eq = require('../utils/equipos');
const { normalizarOpcionesEquipos } = require('../utils/equiposOpciones');
const { construirPayloadConfiguracionSistema } = require('../utils/configuracionSistema');

const app = express();
app.use(express.json());
app.use('/api/equipos', require('../routes/equipos'));
app.use('/api/servicio-tecnico', require('../routes/servicioTecnico'));

let server;
let base;
test.before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());
test.beforeEach(() => {
  moduloActivo = true;
  opcionesModulo = {};
  for (const k of Object.keys(tablas)) tablas[k].length = 0;
  tablas.clientes.push({ id: 1, empresaId: 1, razonSocial: 'JUAN PEREZ', identificacion: '1710034065' });
  tablas.clientes.push({ id: 2, empresaId: 2, razonSocial: 'OTRA EMPRESA', identificacion: '0999999999' });
  tablas.usuarios.push({ id: 1, empresaId: 1, nombre: 'Admin', rol: 'admin', activo: true });
  tablas.usuarios.push({ id: 7, empresaId: 1, nombre: 'Tecnico Uno', rol: 'tecnico', activo: true });
  tablas.empresas.push({ id: 1, ruc: '1790000000001', razonSocial: 'TALLER SA' });
  tablas.facturas.push({ id: 50, empresaId: 1, numeroFactura: '001-001-000000050', importeTotal: 20 });
});

async function llamar(ruta, { method = 'GET', body, rol } = {}) {
  const r = await fetch(`${base}${ruta}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(rol ? { 'x-rol': rol } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
}

// IMEI de ejemplo con dígito verificador correcto.
const IMEI_OK = '490154203237518';
const IMEI_OK_2 = '356938035643809';

// ─── Utilidades puras ──────────────────────────────────────────────────────

test('IMEI: 15 dígitos con dígito verificador (Luhn)', () => {
  assert.ok(eq.imeiValido(IMEI_OK));
  assert.ok(eq.imeiValido(IMEI_OK_2));
  assert.ok(!eq.imeiValido('490154203237519'), 'dígito verificador malo');
  assert.ok(!eq.imeiValido('49015420323751'), '14 dígitos');
  assert.ok(!eq.imeiValido('49015420323751A'));
  assert.equal(eq.normalizarIdentificador('49-015420 323751 8', 'imei'), IMEI_OK);
  assert.equal(eq.normalizarIdentificador(' c02x-12 ab ', 'alfanumerico'), 'C02X12AB');
});

test('validarIdentificadores: obligatorios, IMEI inválido y repetidos', () => {
  const tipo = { identificadores: eq.PLANTILLAS.celulares.identificadores };
  const ok = eq.validarIdentificadores(tipo, { imei1: IMEI_OK, imei2: IMEI_OK_2 });
  assert.equal(ok.principal, IMEI_OK);
  assert.equal(ok.lista.length, 2);
  assert.throws(() => eq.validarIdentificadores(tipo, { imei2: IMEI_OK_2 }), /Falta IMEI 1/);
  assert.throws(() => eq.validarIdentificadores(tipo, { imei1: '490154203237519' }), /no es válido/);
  assert.throws(() => eq.validarIdentificadores(tipo, { imei1: IMEI_OK, imei2: IMEI_OK }), /repetido/);
  // Sin tipo: serie libre obligatoria
  assert.equal(eq.validarIdentificadores(null, { serie: 'abc 123' }).principal, 'ABC 123');
});

test('garantía: suma de meses con fin de mes y estado vigente/vencido', () => {
  assert.equal(eq.sumarMeses(new Date('2026-01-31T12:00:00Z'), 1).toISOString().slice(0, 10), '2026-02-28');
  assert.equal(eq.calcularGarantiaHasta(new Date('2026-03-15T12:00:00Z'), 12).toISOString().slice(0, 10), '2027-03-15');
  assert.equal(eq.calcularGarantiaHasta(new Date(), 0), null);
  const ahora = new Date('2026-06-01T00:00:00Z');
  assert.equal(eq.estadoGarantia({ garantiaHasta: '2026-06-11T00:00:00Z' }, ahora).vigente, true);
  assert.equal(eq.estadoGarantia({ garantiaHasta: '2026-05-01T00:00:00Z' }, ahora).vigente, false);
  assert.equal(eq.mesesGarantia({ garantiaMesesNuevo: 12, garantiaMesesReacond: 3 }, 'REACONDICIONADO'), 3);
});

test('órdenes: transiciones, ítems y totales', () => {
  assert.ok(eq.transicionPermitida('RECIBIDO', 'EN_DIAGNOSTICO'));
  assert.ok(eq.transicionPermitida('EN_REPARACION', 'LISTO'));
  assert.ok(!eq.transicionPermitida('RECIBIDO', 'ENTREGADO'), 'entregar tiene su propio endpoint');
  assert.ok(!eq.transicionPermitida('ENTREGADO', 'EN_REPARACION'));
  const items = eq.normalizarItems([
    { tipo: 'REPUESTO', codigoPrincipal: 'PANT-01', descripcion: 'Pantalla', cantidad: 1, precioUnitario: 40, ivaPorcentaje: 15 },
    { tipo: 'MANO_OBRA', descripcion: 'Cambio de pantalla', cantidad: 1, precioUnitario: 10, ivaPorcentaje: 15 },
  ]);
  assert.deepEqual(eq.calcularTotalesItems(items), { subtotal: 50, iva: 7.5, total: 57.5 });
  assert.throws(() => eq.normalizarItems([{ descripcion: '', cantidad: 1, precioUnitario: 1 }]), /descripción/);
  assert.throws(() => eq.normalizarItems([{ descripcion: 'x', cantidad: 0, precioUnitario: 1 }]), /cantidad/);
  assert.match(eq.generarCodigoConsulta(), /^[A-HJ-NP-Z2-9]{10}$/);
});

test('configuración: el módulo viene apagado y se activa por empresa sin depender del plan', () => {
  const base = construirPayloadConfiguracionSistema({ tipoSistema: 'lite', modulosContratados: ['facturacionHabilitada'] }, {});
  assert.equal(base.equiposHabilitado, false);
  const activo = construirPayloadConfiguracionSistema({ tipoSistema: 'lite', modulosContratados: ['facturacionHabilitada'] }, { equiposHabilitado: true, equiposOpciones: { rubro: 'computadoras', diasAbandono: '-5' } });
  assert.equal(activo.equiposHabilitado, true);
  // Ya no hay "rubro": un negocio puede vender de todo; el tipo lo da cada producto.
  assert.equal('rubro' in activo.equiposOpciones, false);
  assert.equal(activo.equiposOpciones.diasAbandono, 1);
  // Restaurante sigue igual (no se tocó).
  assert.equal(activo.restauranteHabilitado, false);
  const op = normalizarOpcionesEquipos('{no es json');
  assert.equal(op.tallerHabilitado, true);
});

test('tipos base: se crean los cuatro una sola vez, sin elegir rubro', async () => {
  const creados = [];
  const db = { equipos_tipos: {
    count: async () => creados.length,
    createMany: async ({ data, skipDuplicates }) => { assert.equal(skipDuplicates, true); creados.push(...data); return { count: data.length }; },
  } };
  assert.equal(await eq.asegurarTiposBase(db, 7), 4);
  assert.deepEqual(creados.map((t) => t.plantilla), ['celulares', 'computadoras', 'electrodomesticos', 'generico']);
  assert.ok(creados.every((t) => t.empresaId === 7));
  assert.equal(creados[0].identificadores[0].validacion, 'imei');
  assert.equal(await eq.asegurarTiposBase(db, 7), 0);
});

// ─── Rutas ─────────────────────────────────────────────────────────────────

test('con el módulo apagado las rutas responden 403', async () => {
  moduloActivo = false;
  assert.equal((await llamar('/equipos')).status, 403);
  assert.equal((await llamar('/servicio-tecnico/ordenes')).status, 403);
});

test('tipos de equipo desde plantilla y registro de stock con IMEI único', async () => {
  const t = await llamar('/equipos/tipos', { method: 'POST', body: { plantilla: 'celulares' } });
  assert.equal(t.status, 201);
  assert.equal(t.body.data.nombre, 'Celulares y tablets');
  const tipoId = t.body.data.id;

  const malo = await llamar('/equipos', { method: 'POST', body: { equipoTipoId: tipoId, identificadores: { imei1: '490154203237519' } } });
  assert.equal(malo.status, 400);

  const e1 = await llamar('/equipos', { method: 'POST', body: { equipoTipoId: tipoId, marca: 'Samsung', modelo: 'A15', identificadores: { imei1: IMEI_OK, imei2: IMEI_OK_2 }, atributos: { color: 'Negro' }, costo: 120.456 } });
  assert.equal(e1.status, 201);
  assert.equal(e1.body.data.estado, 'EN_STOCK');
  assert.equal(e1.body.data.costo, 120.46);

  // El IMEI 2 de la primera unidad tampoco se puede reutilizar.
  const dup = await llamar('/equipos', { method: 'POST', body: { equipoTipoId: tipoId, identificadores: { imei1: IMEI_OK_2 } } });
  assert.equal(dup.status, 409);

  const busq = await llamar(`/equipos/buscar?valor=${IMEI_OK_2}`);
  assert.equal(busq.status, 200);
  assert.equal(busq.body.data.id, e1.body.data.id);

  // Un cajero puede recibir equipos de clientes, no ingresar stock propio.
  const cajero = await llamar('/equipos', { method: 'POST', rol: 'cajero', body: { identificadores: { serie: 'X1' } } });
  assert.equal(cajero.status, 403);
  // Un rol sin permisos del módulo no ve nada.
  assert.equal((await llamar('/equipos', { rol: 'contador' })).status, 403);
});

test('venta manual calcula la garantía y la devolución la limpia', async () => {
  const t = await llamar('/equipos/tipos', { method: 'POST', body: { plantilla: 'celulares', garantiaMesesNuevo: 6 } });
  const e = await llamar('/equipos', { method: 'POST', body: { equipoTipoId: t.body.data.id, identificadores: { imei1: IMEI_OK } } });
  const id = e.body.data.id;
  const sinCliente = await llamar(`/equipos/${id}/estado`, { method: 'POST', body: { estado: 'VENDIDO' } });
  assert.equal(sinCliente.status, 400);
  const otraEmpresa = await llamar(`/equipos/${id}/estado`, { method: 'POST', body: { estado: 'VENDIDO', clienteId: 2 } });
  assert.equal(otraEmpresa.status, 404, 'no se puede usar un cliente de otra empresa');
  const v = await llamar(`/equipos/${id}/estado`, { method: 'POST', body: { estado: 'VENDIDO', clienteId: 1, fechaVenta: '2026-12-01T12:00:00Z' } });
  assert.equal(v.status, 200);
  assert.equal(new Date(v.body.data.garantiaHasta).toISOString().slice(0, 10), '2027-06-01');
  const ficha = await llamar(`/equipos/${id}`);
  assert.equal(ficha.body.data.eventos[0].tipo, 'VENTA');
  assert.equal(ficha.body.data.garantia.vigente, true);
  const d = await llamar(`/equipos/${id}/estado`, { method: 'POST', body: { estado: 'EN_STOCK', motivo: 'Devolución' } });
  assert.equal(d.body.data.garantiaHasta, null);
  assert.equal(d.body.data.clienteId, null);
});

test('taller: recepción, clave cifrada, presupuesto, entrega con factura e historial', async () => {
  const r = await llamar('/servicio-tecnico/ordenes', {
    method: 'POST',
    rol: 'cajero',
    body: {
      clienteId: 1,
      equipo: { marca: 'Apple', modelo: 'iPhone 12', identificadores: { serie: 'f17xk-01' } },
      fallaReportada: 'No carga',
      accesoriosRecibidos: 'Cargador',
      claveDesbloqueo: '1234',
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.equal(r.body.data.numero, 1);
  assert.equal(r.body.data.tieneClave, true);
  assert.equal(r.body.data.claveDesbloqueo, undefined, 'la clave nunca se devuelve en la orden');
  const ordenId = r.body.data.id;
  const guardada = tablas.ordenes_servicio[0].claveDesbloqueo;
  assert.ok(guardada.startsWith('enc:') && !guardada.includes('1234'), 'clave cifrada en la BD');
  const equipo = tablas.equipos[0];
  assert.equal(equipo.propietario, 'CLIENTE');
  assert.equal(equipo.estado, 'EN_TALLER');
  assert.equal(equipo.identificadorPrincipal, 'F17XK-01', 'sin tipo: serie libre en mayúsculas');

  // Segunda orden del mismo equipo mientras la primera está abierta: no.
  const doble = await llamar('/servicio-tecnico/ordenes', { method: 'POST', body: { clienteId: 1, equipoId: equipo.id, fallaReportada: 'Otra' } });
  assert.equal(doble.status, 409);

  // Clave: el cajero no puede verla; el técnico sí y queda registrado.
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${ordenId}/clave`, { rol: 'cajero' })).status, 403);
  const clave = await llamar(`/servicio-tecnico/ordenes/${ordenId}/clave`, { rol: 'tecnico' });
  assert.equal(clave.body.data.clave, '1234');
  assert.ok(tablas.equipos_eventos.some((e) => e.tipo === 'CLAVE_CONSULTADA'));

  // Técnico: diagnóstico + ítems; pasa a espera de aprobación.
  const u = await llamar(`/servicio-tecnico/ordenes/${ordenId}`, {
    method: 'PUT', rol: 'tecnico',
    body: { diagnostico: 'Puerto de carga dañado', presupuesto: 23, tecnicoId: 7, items: [
      { tipo: 'REPUESTO', codigoPrincipal: 'PUERTO-IP12', descripcion: 'Puerto de carga', cantidad: 1, precioUnitario: 15, ivaPorcentaje: 15 },
      { tipo: 'MANO_OBRA', descripcion: 'Mano de obra', cantidad: 1, precioUnitario: 5, ivaPorcentaje: 15 },
    ] },
  });
  assert.equal(u.status, 200, JSON.stringify(u.body));
  assert.equal(u.body.data.totales.total, 23);
  { const rr = await llamar(`/servicio-tecnico/ordenes/${ordenId}/estado`, { method: 'POST', body: { estado: 'EN_DIAGNOSTICO' } }); assert.equal(rr.status, 200, JSON.stringify(rr.body)); }
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${ordenId}/estado`, { method: 'POST', body: { estado: 'ESPERA_APROBACION' } })).status, 200);
  // Saltos no permitidos
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${ordenId}/estado`, { method: 'POST', body: { estado: 'ENTREGADO' } })).status, 400);

  const sinNombre = await llamar(`/servicio-tecnico/ordenes/${ordenId}/aprobacion`, { method: 'POST', body: { aprobado: true } });
  assert.equal(sinNombre.status, 400);
  const ap = await llamar(`/servicio-tecnico/ordenes/${ordenId}/aprobacion`, { method: 'POST', body: { aprobado: true, aprobadoPor: 'Juan por WhatsApp' } });
  assert.equal(ap.body.data.estado, 'EN_REPARACION');

  // No se entrega antes de estar LISTO.
  const pronto = await llamar(`/servicio-tecnico/ordenes/${ordenId}/entregar`, { method: 'POST', body: { tipo: 'factura', documentoId: 50 } });
  assert.equal(pronto.status, 400);
  await llamar(`/servicio-tecnico/ordenes/${ordenId}/estado`, { method: 'POST', body: { estado: 'LISTO' } });

  // Entrega sin cobro con valores pendientes exige motivo.
  const sinMotivo = await llamar(`/servicio-tecnico/ordenes/${ordenId}/entregar`, { method: 'POST', body: { sinCobro: true } });
  assert.equal(sinMotivo.status, 400);
  // El técnico no entrega (solo caja/recepción con permiso).
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${ordenId}/entregar`, { method: 'POST', rol: 'tecnico', body: { tipo: 'factura', documentoId: 50 } })).status, 403);
  // Factura inexistente
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${ordenId}/entregar`, { method: 'POST', body: { tipo: 'factura', documentoId: 999 } })).status, 404);

  const ent = await llamar(`/servicio-tecnico/ordenes/${ordenId}/entregar`, { method: 'POST', body: { tipo: 'factura', documentoId: 50 } });
  assert.equal(ent.status, 200, JSON.stringify(ent.body));
  assert.equal(ent.body.data.estado, 'ENTREGADO');
  assert.equal(tablas.ordenes_servicio[0].facturaId, 50);
  assert.equal(tablas.ordenes_servicio[0].claveDesbloqueo, null, 'la clave se borra al entregar');
  assert.equal(tablas.equipos[0].estado, 'ENTREGADO');

  const ficha = await llamar(`/equipos/${equipo.id}`);
  const tipos = ficha.body.data.eventos.map((e) => e.tipo);
  for (const t of ['REGISTRO_CLIENTE', 'INGRESO_TALLER', 'DIAGNOSTICO', 'PRESUPUESTO_APROBADO', 'REPARACION_LISTA', 'ENTREGA']) {
    assert.ok(tipos.includes(t), `falta el evento ${t}: ${tipos}`);
  }

  // Reingreso: nueva orden con número 2 y ve la anterior.
  const r2 = await llamar('/servicio-tecnico/ordenes', { method: 'POST', body: { clienteId: 1, equipoId: equipo.id, fallaReportada: 'Pantalla', tipo: 'MANTENIMIENTO' } });
  assert.equal(r2.body.data.numero, 2);
  const det = await llamar(`/servicio-tecnico/ordenes/${r2.body.data.id}`);
  assert.equal(det.body.data.ordenesAnteriores.length, 1);
  assert.equal(det.body.data.tieneClave, false);
});

test('taller: stock propio no entra al taller, anulación devuelve el equipo y técnicos', async () => {
  const stock = await llamar('/equipos', { method: 'POST', body: { identificadores: { serie: 'STOCK1' } } });
  const r = await llamar('/servicio-tecnico/ordenes', { method: 'POST', body: { clienteId: 1, equipoId: stock.body.data.id, fallaReportada: 'x' } });
  assert.equal(r.status, 400);

  const o = await llamar('/servicio-tecnico/ordenes', { method: 'POST', body: { clienteId: 1, equipo: { identificadores: { serie: 'CLI-9' } }, fallaReportada: 'No enciende' } });
  assert.equal((await llamar(`/servicio-tecnico/ordenes/${o.body.data.id}/anular`, { method: 'POST', body: {} })).status, 400);
  const an = await llamar(`/servicio-tecnico/ordenes/${o.body.data.id}/anular`, { method: 'POST', body: { motivo: 'Cliente desistió' } });
  assert.equal(an.body.data.estado, 'ANULADA');
  assert.equal(tablas.equipos.find((e) => e.id === o.body.data.equipoId).estado, 'ENTREGADO');

  const tec = await llamar('/servicio-tecnico/tecnicos');
  assert.deepEqual(tec.body.data.map((t) => t.id).sort(), [1, 7]);

  // Taller desactivado dentro del módulo.
  opcionesModulo = { tallerHabilitado: false };
  assert.equal((await llamar('/servicio-tecnico/ordenes')).status, 403);
  assert.equal((await llamar('/equipos')).status, 200, 'el registro de equipos sigue disponible');
});

test('rol técnico: existe, tiene permisos del taller y no de facturación', () => {
  const { esRolValido, obtenerRolLabel, normalizarRol } = require('../utils/roles');
  assert.ok(esRolValido('tecnico'));
  assert.equal(obtenerRolLabel('tecnico'), 'Técnico');
  assert.equal(normalizarRol('Técnica'), 'tecnico');
  assert.ok(tienePermiso('tecnico', 'servicio.tecnico'));
  assert.ok(tienePermiso('tecnico', 'equipos.ver'));
  assert.ok(!tienePermiso('tecnico', 'servicio.entregar'));
  assert.ok(!tienePermiso('tecnico', 'facturacion.emitir'));
  assert.ok(!tienePermiso('cajero', 'servicio.tecnico'));
});
