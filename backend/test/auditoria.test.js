// Auditoría ampliada (2026-12-21): registro automático de cambios
// (utils/auditoria.js) y consulta (routes/auditoria.js). Base en memoria.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── Base de datos en memoria (solo lo que usan estas piezas) ────────────
let filas = [];
const usuarios = [
  { id: 1, nombre: 'Ana Admin', username: 'ana' },
  { id: 2, nombre: 'Carlos Cajero', username: 'carlos' },
];
function cumple(f, where = {}) {
  return Object.entries(where).every(([k, c]) => {
    const v = f[k];
    if (c && typeof c === 'object' && !(c instanceof Date)) {
      if ('not' in c) return v !== c.not && v !== undefined;
      if ('in' in c) return c.in.includes(v);
      const t = new Date(v).getTime();
      return (!c.gte || t >= c.gte.getTime()) && (!c.lte || t <= c.lte.getTime());
    }
    return v === c;
  });
}
const db = {
  auditoria: {
    create: async ({ data }) => {
      const fila = { id: filas.length + 1, fecha: new Date(), empresaId: 1, ...data };
      if (data.usuario?.connect) { fila.usuarioId = data.usuario.connect.id; delete fila.usuario; }
      filas.push(fila);
      return fila;
    },
    findMany: async ({ where, distinct, select, include, skip = 0, take }) => {
      let r = filas.filter((f) => cumple(f, where)).sort((a, b) => b.fecha - a.fecha || b.id - a.id);
      if (distinct) {
        const vistos = new Set();
        r = r.filter((f) => { const k = f[distinct[0]]; if (vistos.has(k)) return false; vistos.add(k); return true; });
      }
      r = r.slice(skip, take ? skip + take : undefined);
      if (include?.usuario) r = r.map((f) => ({ ...f, usuario: usuarios.find((u) => u.id === f.usuarioId) || null }));
      if (select) r = r.map((f) => Object.fromEntries(Object.keys(select).map((k) => [k, f[k]])));
      return r;
    },
    count: async ({ where }) => filas.filter((f) => cumple(f, where)).length,
  },
  usuarios: {
    findMany: async ({ where }) => usuarios.filter((u) => where.id.in.includes(u.id)),
  },
};

function stub(rel, exportsObj) {
  const file = require.resolve(path.join(__dirname, '..', rel));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsObj };
}
stub('config/prisma', db);
// Sesión simulada: el rol llega en la cabecera X-Rol (sin cabecera: sin sesión).
const { tienePermiso } = require('../utils/roles');
stub('middleware/auth', {
  proteger: (req, res, next) => {
    const rol = req.headers['x-rol'];
    if (!rol) return res.status(401).json({ success: false });
    req.usuario = { id: rol === 'cajero' ? 2 : 1, rol, permisosExtra: [] };
    req.empresa = { id: 1 };
    next();
  },
  autorizarPermiso: (permiso) => (req, res, next) => (
    tienePermiso(req.usuario.rol, permiso, req.usuario.permisosExtra) ? next() : res.status(403).json({ success: false })),
});

const { middlewareAuditoria, registrarAuditoria, _interno } = require('../utils/auditoria');
const rutaAuditoria = require('../routes/auditoria');

test.beforeEach(() => { filas = []; });

// ── Reglas ──────────────────────────────────────────────────────────────
test('solo se auditan cambios: no consultas, ni rutas públicas o de mucho tráfico', () => {
  const { esAuditable } = _interno;
  assert.equal(esAuditable('POST', '/api/facturas'), true);
  assert.equal(esAuditable('PUT', '/api/productos/5'), true);
  assert.equal(esAuditable('DELETE', '/api/clientes/3?x=1'), true);
  assert.equal(esAuditable('GET', '/api/facturas'), false);
  assert.equal(esAuditable('POST', '/api/clientes/buscar'), false);
  assert.equal(esAuditable('POST', '/api/facturas/12/pdf'), false);
  assert.equal(esAuditable('POST', '/api/auth/login'), false);
  assert.equal(esAuditable('POST', '/api/agente-impresion/trabajos'), false);
  assert.equal(esAuditable('POST', '/api/contacto'), false);
  assert.equal(esAuditable('POST', '/api/ext/v1/facturas'), false);
  assert.equal(esAuditable('POST', '/api/auth/cambiar-password'), true);
});

test('acción, módulo y registro salen de la ruta', () => {
  const { accionDe, moduloDe, registroDe } = _interno;
  assert.equal(accionDe('POST', '/api/facturas'), 'CREAR');
  assert.equal(accionDe('PUT', '/api/productos/5'), 'EDITAR');
  assert.equal(accionDe('DELETE', '/api/productos/5'), 'ELIMINAR');
  assert.equal(accionDe('POST', '/api/facturas/8/anular'), 'ANULAR');
  assert.equal(accionDe('POST', '/api/caja/cierre'), 'CERRAR');
  assert.equal(accionDe('POST', '/api/caja/apertura'), 'ABRIR');
  assert.equal(accionDe('POST', '/api/auth/cambiar-password'), 'CAMBIAR_CONTRASENA');
  assert.equal(moduloDe('/api/notas-venta/4/anular'), 'notas-venta');
  assert.equal(registroDe('/api/notas-venta/4/anular'), 4);
  assert.equal(registroDe('/api/facturas'), null);
});

test('los datos sensibles y los archivos no se guardan', () => {
  const l = _interno.limpiar({
    nombre: 'Ana', password: 'secreta123', clave: '1234', firmaP12: 'MIIK…', claveDesbloqueo: '0000',
    patronDesbloqueo: [1, 2, 3], logo: 'data:image/png;base64,AAAA', claveAcceso: '2112202601...',
    detalles: Array.from({ length: 20 }, (_, i) => ({ i })),
  });
  assert.equal(l.nombre, 'Ana');
  for (const k of ['password', 'clave', 'firmaP12', 'claveDesbloqueo', 'patronDesbloqueo']) assert.equal(l[k], '(oculto)', k);
  assert.equal(l.logo, '(archivo)');
  assert.equal(l.claveAcceso, '2112202601...'); // la clave de acceso del SRI no es secreta
  assert.equal(l.detalles.length, 16);
  assert.equal(l.detalles[15], '(+5 más)');
});

test('diferencias: solo los campos que cambiaron', () => {
  const d = _interno.diferencias(
    { precioUnitario: '1.50', nombre: 'Cola', updatedAt: new Date(1), password: 'x', stock: 3 },
    { precioUnitario: '1.75', nombre: 'Cola', updatedAt: new Date(2), password: 'y', otro: 1 },
  );
  assert.deepEqual(d.antes, { precioUnitario: '1.50', password: '(oculto)' });
  assert.deepEqual(d.despues, { precioUnitario: '1.75', password: '(cambiado)' });
});

// ── Middleware ──────────────────────────────────────────────────────────
async function llamar(metodo, ruta, { rol = 'admin', cuerpo, montar } = {}) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.prisma = db; next(); });
  app.use(middlewareAuditoria);
  const sesion = (req, _res, next) => {
    if (rol) { req.usuario = { id: rol === 'cajero' ? 2 : 1, rol }; req.empresa = { id: 1 }; }
    next();
  };
  montar(app, sesion);
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}${ruta}`, {
      method: metodo, headers: { 'Content-Type': 'application/json', 'User-Agent': 'prueba' }, body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    await r.text();
    await new Promise((res) => setTimeout(res, 30)); // el registro se escribe al terminar la respuesta
    return r.status;
  } finally {
    await new Promise((res) => server.close(res));
  }
}

test('crear: guarda usuario, módulo, id creado y el cuerpo sin la contraseña', async () => {
  await llamar('POST', '/api/clientes', {
    cuerpo: { nombre: 'Juan', password: 'no-guardar' },
    montar: (app, s) => app.post('/api/clientes', s, (req, res) => res.status(201).json({ success: true, data: { id: 41 } })),
  });
  assert.equal(filas.length, 1);
  const [f] = filas;
  assert.equal(f.usuarioId, 1);
  assert.equal(f.empresaId, 1);
  assert.equal(f.accion, 'CREAR');
  assert.equal(f.tabla, 'clientes');
  assert.equal(f.registroId, 41);
  assert.equal(f.userAgent, 'prueba');
  assert.deepEqual(f.datosNuevos, { ruta: 'POST /api/clientes', cuerpo: { nombre: 'Juan', password: '(oculto)' } });
});

test('editar con «antes»: guarda solo lo que cambió (precio)', async () => {
  await llamar('PUT', '/api/productos/5', {
    cuerpo: { precioUnitario: 1.75 },
    montar: (app, s) => app.put('/api/productos/:id', s, (req, res) => {
      req.auditoria = { antes: { id: 5, nombre: 'Cola', precioUnitario: '1.50' }, tabla: 'productos', registroId: 5 };
      res.json({ data: { id: 5, nombre: 'Cola', precioUnitario: '1.75' } });
    }),
  });
  const [f] = filas;
  assert.equal(f.accion, 'EDITAR');
  assert.equal(f.registroId, 5);
  assert.deepEqual(f.datosAntes, { precioUnitario: '1.50' });
  assert.deepEqual(f.datosNuevos.cambios, { precioUnitario: '1.75' });
  assert.equal(f.datosNuevos.cuerpo, undefined);
});

test('no registra: errores, consultas, sin sesión, ni duplica lo ya registrado', async () => {
  await llamar('POST', '/api/facturas', { montar: (app, s) => app.post('/api/facturas', s, (_q, res) => res.status(400).json({})) });
  await llamar('POST', '/api/clientes/buscar', { montar: (app, s) => app.post('/api/clientes/buscar', s, (_q, res) => res.json({ data: [] })) });
  await llamar('POST', '/api/clientes', { rol: null, montar: (app, s) => app.post('/api/clientes', s, (_q, res) => res.json({})) });
  assert.equal(filas.length, 0);
  await llamar('POST', '/api/facturas/3/anular', {
    montar: (app, s) => app.post('/api/facturas/:id/anular', s, async (req, res) => {
      await registrarAuditoria({ req, usuarioId: req.usuario.id, accion: 'ANULAR', tabla: 'facturas', registroId: 3, datosNuevos: { motivo: 'error' } });
      res.json({ success: true });
    }),
  });
  assert.equal(filas.length, 1);
  assert.deepEqual(filas[0].datosNuevos, { motivo: 'error' });
});

// ── Consulta ────────────────────────────────────────────────────────────
async function consultar(ruta, rol = 'admin') {
  const app = express();
  app.use('/api/auditoria', rutaAuditoria);
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}/api/auditoria${ruta}`, { headers: rol ? { 'X-Rol': rol } : {} });
    const texto = await r.text();
    return { status: r.status, tipo: r.headers.get('content-type'), texto, body: texto.startsWith('{') ? JSON.parse(texto) : null };
  } finally {
    await new Promise((res) => server.close(res));
  }
}

function sembrar() {
  const base = (dia, extra) => ({ id: filas.length + 1, empresaId: 1, fecha: new Date(`2026-12-${dia}T15:00:00Z`), ip: '10.0.0.1', ...extra });
  filas.push(base(19, { usuarioId: 1, accion: 'LOGIN', tabla: 'auth' }));
  filas.push(base(20, { usuarioId: 2, accion: 'CREAR', tabla: 'facturas', registroId: 10, datosNuevos: { ruta: 'POST /api/facturas', cuerpo: { total: 5 } } }));
  filas.push(base(21, { usuarioId: 1, accion: 'EDITAR', tabla: 'productos', registroId: 5, datosAntes: { precioUnitario: '1.50' }, datosNuevos: { ruta: 'PUT /api/productos/5', cambios: { precioUnitario: '1.75' } } }));
  filas.push(base(21, { empresaId: 2, usuarioId: 1, accion: 'CREAR', tabla: 'clientes' })); // otra empresa
}

test('consulta: solo administrador y contador; filtros y solo la empresa activa', async () => {
  sembrar();
  assert.equal((await consultar('/', null)).status, 401);
  assert.equal((await consultar('/', 'cajero')).status, 403);
  assert.equal((await consultar('/', 'supervisor')).status, 403);
  assert.equal((await consultar('/', 'contador')).status, 200);

  const todo = await consultar('/');
  assert.equal(todo.body.total, 3);
  assert.equal(todo.body.data[0].tabla, 'productos'); // más reciente primero
  assert.equal(todo.body.data[0].usuario.nombre, 'Ana Admin');

  assert.equal((await consultar('/?usuarioId=2')).body.total, 1);
  assert.equal((await consultar('/?modulo=productos&accion=EDITAR')).body.total, 1);
  assert.equal((await consultar('/?desde=2026-12-20&hasta=2026-12-20')).body.total, 1);
  assert.equal((await consultar('/?limite=2&pagina=2')).body.data.length, 1);

  const filtros = (await consultar('/filtros')).body.data;
  assert.deepEqual(filtros.modulos, ['auth', 'facturas', 'productos']);
  assert.deepEqual(filtros.acciones, ['CREAR', 'EDITAR', 'LOGIN']);
  assert.deepEqual(filtros.usuarios.map((u) => u.id).sort(), [1, 2]);
});

test('exportar: CSV con antes → después', async () => {
  sembrar();
  const r = await consultar('/exportar?modulo=productos');
  assert.equal(r.status, 200);
  assert.match(r.tipo, /text\/csv/);
  const lineas = r.texto.replace(/^\uFEFF/, '').split('\r\n');
  assert.equal(lineas[0], 'Fecha;Usuario;Acción;Módulo;Registro;IP;Detalle');
  assert.equal(lineas.length, 2);
  assert.match(lineas[1], /Ana Admin \(ana\);EDITAR;productos;5;10\.0\.0\.1;precioUnitario: 1\.50 → 1\.75$/);
});
