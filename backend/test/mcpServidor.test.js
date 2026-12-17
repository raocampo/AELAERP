const test = require('node:test');
const assert = require('node:assert/strict');
const { procesarCuerpo, procesarMensaje, herramientasPara, rango } = require('../utils/mcpServidor');
const { generarToken, leerToken, hashToken } = require('../utils/mcpTokens');

const empresa = { id: 1, razonSocial: 'Comercial Prueba', ruc: '1790011111001' };
const ctxCon = (rol, permisosExtra = []) => ({ db: {}, empresa, usuario: { nombre: 'Ana', rol, permisosExtra } });

test('initialize negocia la versión y anuncia herramientas', async () => {
  const r = await procesarMensaje({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }, ctxCon('admin'));
  assert.equal(r.result.protocolVersion, '2025-03-26');
  assert.ok(r.result.capabilities.tools);
  assert.equal(r.result.serverInfo.name, 'aela-erp');
  const r2 = await procesarMensaje({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } }, ctxCon('admin'));
  assert.equal(r2.result.protocolVersion, '2025-06-18');
});

test('notificaciones no llevan respuesta (HTTP 202) y métodos desconocidos dan -32601', async () => {
  const n = await procesarCuerpo({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctxCon('admin'));
  assert.deepEqual(n, { status: 202, body: null });
  const d = await procesarCuerpo({ jsonrpc: '2.0', id: 3, method: 'algo/raro' }, ctxCon('admin'));
  assert.equal(d.body.error.code, -32601);
  const inv = await procesarCuerpo({ hola: 1 }, ctxCon('admin'));
  assert.equal(inv.body.error.code, -32600);
});

test('las herramientas dependen del rol y todas son de solo lectura', () => {
  const admin = herramientasPara(ctxCon('admin').usuario).map((h) => h.name);
  assert.ok(admin.includes('resumen_ventas') && admin.includes('compras_por_revisar'));
  assert.ok(herramientasPara(ctxCon('admin').usuario).every((h) => h.annotations.readOnlyHint && !h.annotations.destructiveHint));
  const operador = herramientasPara(ctxCon('operador').usuario).map((h) => h.name);
  assert.ok(operador.includes('info_empresa'));
  assert.ok(!operador.includes('compras_por_revisar'));
  // Un permiso individual abre la herramienta correspondiente.
  const conExtra = herramientasPara(ctxCon('operador', ['compras.gestionar']).usuario).map((h) => h.name);
  assert.ok(conExtra.includes('compras_por_revisar'));
});

test('tools/call: permiso negado, fecha inválida e info_empresa', async () => {
  const negado = await procesarMensaje({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'compras_por_revisar', arguments: {} } }, ctxCon('operador'));
  assert.equal(negado.result.isError, true);
  const fecha = await procesarMensaje({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'resumen_ventas', arguments: { desde: '01/12/2026' } } }, ctxCon('admin'));
  assert.equal(fecha.result.isError, true);
  assert.match(fecha.result.content[0].text, /AAAA-MM-DD/);
  const info = await procesarMensaje({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'info_empresa' } }, ctxCon('admin'));
  assert.equal(info.result.structuredContent.empresa.ruc, '1790011111001');
  const nada = await procesarMensaje({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'emitir_factura' } }, ctxCon('admin'));
  assert.equal(nada.error.code, -32602);
});

test('rango por defecto: mes en curso; desde > hasta es error', () => {
  const r = rango({});
  assert.match(r.desde, /^\d{4}-\d{2}-01$/);
  assert.throws(() => rango({ desde: '2026-12-10', hasta: '2026-12-01' }));
  const r2 = rango({ desde: '2026-11-01', hasta: '2026-11-30' });
  assert.equal(r2.where.lte.toISOString(), '2026-11-30T23:59:59.999Z');
});

test('claves: llevan el tenant, rechazan formatos extraños y se guardan como hash', () => {
  const t = generarToken('mprq');
  assert.deepEqual(leerToken(t), { valido: true, tenantSlug: 'mprq' });
  const p = generarToken(null);
  assert.deepEqual(leerToken(p), { valido: true, tenantSlug: null });
  assert.equal(leerToken('abc').valido, false);
  assert.equal(leerToken(`aela_mcp.${Buffer.from('../x').toString('base64url')}.${'a'.repeat(48)}`).valido, false);
  assert.equal(hashToken(t).length, 64);
  assert.notEqual(generarToken('mprq'), t);
});

// ─── Fase 2: acciones con confirmación ─────────────────────────────────────
const { nuevoCodigo, inferirTipoIdentificacion } = require('../utils/mcpAcciones');

test('acciones: ocultas con clave de solo lectura, visibles con permiso y clave que las permite', async () => {
  const admin = ctxCon('admin').usuario;
  const soloLectura = herramientasPara(admin, { permiteAcciones: false }).map((h) => h.name);
  assert.ok(!soloLectura.includes('preparar_proforma') && !soloLectura.includes('confirmar_operacion'));
  const conAcciones = herramientasPara(admin, { permiteAcciones: true });
  const nombres = conAcciones.map((h) => h.name);
  for (const n of ['preparar_proforma', 'preparar_cobro', 'preparar_envio_proforma', 'preparar_aprobacion_compras', 'confirmar_operacion', 'cancelar_operacion']) assert.ok(nombres.includes(n), n);
  // Un contador (compras.gestionar) ve la aprobación de compras aunque no gestione proformas.
  const contador = herramientasPara(ctxCon('contador').usuario, { permiteAcciones: true }).map((h) => h.name);
  assert.ok(contador.includes('preparar_aprobacion_compras'), JSON.stringify(contador));
  const prep = conAcciones.find((h) => h.name === 'preparar_cobro');
  assert.equal(prep.annotations.readOnlyHint, false);
  assert.match(prep.description, /confirmar_operacion/);
  // Un operador sin cxc.gestionar ni proformas.gestionar no ve los preparar_*
  const op = herramientasPara(ctxCon('operador').usuario, { permiteAcciones: true }).map((h) => h.name);
  assert.ok(!op.includes('preparar_cobro'));

  const ctx = { ...ctxCon('admin'), clave: { id: 1, nombre: 'x', permiteAcciones: false } };
  const r = await procesarMensaje({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'preparar_proforma', arguments: { items: [{ producto: 'A' }] } } }, ctx);
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /solo lectura/);
});

test('facturar una proforma exige emitir facturas Y convertir proformas', () => {
  const ve = (rol, extra) => herramientasPara(ctxCon(rol, extra).usuario, { permiteAcciones: true })
    .map((h) => h.name).includes('preparar_factura_desde_proforma');
  assert.equal(ve('admin'), true);
  assert.equal(ve('facturador'), true);
  // El cajero emite facturas pero no convierte proformas; la secretaria gestiona proformas pero no las convierte.
  assert.equal(ve('cajero'), false);
  assert.equal(ve('secretaria'), false);
  assert.equal(ve('cajero', ['proformas.convertir']), true);
  const h = herramientasPara(ctxCon('admin').usuario, { permiteAcciones: true }).find((x) => x.name === 'preparar_factura_desde_proforma');
  assert.equal(h.annotations.readOnlyHint, false);
  assert.match(h.description, /SRI/);
});

test('acciones: código legible y tipo de identificación', () => {
  const c = nuevoCodigo();
  assert.match(c, /^[A-HJ-KM-NP-Z2-9]{4}-[A-HJ-KM-NP-Z2-9]{4}$/);
  assert.notEqual(nuevoCodigo(), c);
  assert.equal(inferirTipoIdentificacion('1790011111001'), '04');
  assert.equal(inferirTipoIdentificacion('1712345678'), '05');
  assert.equal(inferirTipoIdentificacion('9999999999999'), '07');
  assert.equal(inferirTipoIdentificacion('AB123456'), '06');
});
