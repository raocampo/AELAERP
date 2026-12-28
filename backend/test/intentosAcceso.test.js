const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { crearLimiteIntentos, claveIgual } = require('../utils/intentosAcceso');
const appReal = require('../app');

test('la comparación de clave admite Unicode y rechaza entradas inválidas', () => {
  assert.equal(claveIgual('clave prueba á', 'clave prueba á'), true);
  for (const valor of ['', 'otra', null, {}, 123]) assert.equal(claveIgual(valor, 'clave prueba á'), false);
  assert.equal(claveIgual('', ''), false);
});

test('límites por cuenta e IP, expiración y liberación de accesos correctos', async (t) => {
  let fecha = 10000;
  const app = express(); app.use(express.json()); app.set('trust proxy', 1);
  app.use(crearLimiteIntentos({ maxIp: 3, maxUsuario: 2, ventanaMs: 1000, ahora: () => fecha }));
  app.post('/', (req,res) => res.status(req.body.correcto ? 200 : 401).json({ ok: !!req.body.correcto }));
  const server = app.listen(0); t.after(() => new Promise(resolve => server.close(resolve)));
  const enviar = (login,ip,correcto=false) => fetch(`http://127.0.0.1:${server.address().port}`, { method:'POST', headers:{'Content-Type':'application/json','X-Forwarded-For':ip}, body:JSON.stringify({login,correcto}) });
  for (let i=0;i<5;i++) assert.equal((await enviar('bueno','10.1.1.1',true)).status,200);
  assert.equal((await enviar('Ana','10.1.1.1')).status,401);
  assert.equal((await enviar(' ana ','10.1.1.2')).status,401);
  const limitado=await enviar('ANA','10.1.1.3'); assert.equal(limitado.status,429); assert.equal(limitado.headers.get('retry-after'),'1');
  for (const nombre of ['a','b','c']) assert.equal((await enviar(nombre,'10.1.1.4')).status,401);
  assert.equal((await enviar('d','10.1.1.4')).status,429);
  fecha+=1001;
  assert.equal((await enviar('Ana','10.1.1.1')).status,401);
});

test('los dos accesos de administración comparten límite antes de consultar datos', async (t) => {
  const anterior=process.env.SUPER_ADMIN_KEY; process.env.SUPER_ADMIN_KEY='clave-exclusiva-ci';
  t.after(()=>{ if(anterior===undefined)delete process.env.SUPER_ADMIN_KEY;else process.env.SUPER_ADMIN_KEY=anterior; });
  const server=appReal.listen(0); t.after(()=>new Promise(resolve=>server.close(resolve)));
  for(let i=0;i<10;i++) {
    const r=await fetch(`http://127.0.0.1:${server.address().port}/api/super-admin/verificar`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({clave:'incorrecta'})});
    assert.equal(r.status,401);
  }
  for(const ruta of ['/api/super-admin/verificar','/api/suscripcion-pago/admin/aprobar/1']) {
    const r=await fetch(`http://127.0.0.1:${server.address().port}${ruta}`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    assert.equal(r.status,429,ruta);
  }
});
