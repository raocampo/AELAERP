const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');
const mon = require('../utils/monitorErrores');
const { MENSAJE_INTERNO, responderErrorPublico } = require('../utils/respuestasSeguras');

test('la app oculta errores internos JSON y HTML, registra detalle y conserva validación', async (t) => {
  const registros=[];
  mon._interno.setEnviarCorreo(async()=>{});
  t.mock.method(console,'error',(...args)=>registros.push(args.join(' ')));
  const privado='Prisma P2010 consulta configuracion_sri credencial-ficticia-ci';
  function agregar(ruta,handler) {
    app.get(ruta,handler);
    const capa=app._router.stack.pop();
    const index=app._router.stack.findIndex(c=>c.handle.name==='manejarErrorInterno');
    app._router.stack.splice(index,0,capa);
  }
  agregar('/api/prueba-error-ci/json',(req,res)=>res.status(500).json({error:privado,stack:privado,data:{consulta:privado}}));
  agregar('/api/prueba-error-ci/html',(req,res)=>res.status(502).send(`<p>${privado}</p>`));
  agregar('/api/prueba-error-ci/throw',()=>{throw new Error(privado);});
  agregar('/api/prueba-error-ci/validacion',(req,res)=>res.status(400).json({error:'Número de documento requerido'}));
  const publico502 = { ok: false, error: 'No se pudo enviar el correo: buzón inexistente', codigo: 'CORREO_NO_ENTREGADO', data: { correoEstado: 'ERROR', correoIntentos: 1 } };
  const publico503 = { success: false, mensaje: 'Su cuenta está siendo configurada.', codigo: 'TENANT_PROVISIONING', data: { reintentar: true } };
  agregar('/api/prueba-error-ci/502', (req,res)=>responderErrorPublico(res,502,publico502));
  agregar('/api/prueba-error-ci/503', (req,res)=>responderErrorPublico(res,503,publico503));
  const server=app.listen(0);t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base=`http://127.0.0.1:${server.address().port}`;
  for(const tipo of ['json','html','throw']) {
    const r=await fetch(`${base}/api/prueba-error-ci/${tipo}`);
    assert.ok(r.status>=500);const texto=await r.text();assert.ok(!texto.includes(privado));assert.ok(!texto.includes('stack'));
    assert.ok(texto.includes(MENSAJE_INTERNO));
  }
  const validacion=await fetch(`${base}/api/prueba-error-ci/validacion`);
  assert.equal(validacion.status,400);assert.deepEqual(await validacion.json(),{error:'Número de documento requerido'});
  const invalido=await fetch(`${base}/api/auth/login`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{'});
  assert.equal(invalido.status,400);assert.equal((await invalido.json()).mensaje,'El cuerpo JSON no es válido.');
  for (const [estado,cuerpo] of [[502,publico502],[503,publico503]]) {
    const r=await fetch(`${base}/api/prueba-error-ci/${estado}`);
    assert.equal(r.status,estado);assert.deepEqual(await r.json(),cuerpo);
  }
  assert.ok(registros.some(r=>r.includes(privado)));
});
