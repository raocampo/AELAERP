const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { estadoAcceso, montarApi, soloLecturaActual, vigilarAccesoSuscripcion } = require('../utils/accesoSuscripcion');
const { fechaSuscripcion, fechaCivilEC, sumarMesesEC } = require('../utils/fechasSuscripcion');

test('vencimiento civil dura hasta las 23:59:59.999 de Ecuador, sin depender de TZ', () => {
  for (const tz of ['UTC','America/Guayaquil','Asia/Tokyo']) {
    const previo = process.env.TZ; process.env.TZ = tz;
    try {
      assert.equal(fechaSuscripcion('2026-12-29').toISOString(), '2026-12-30T04:59:59.999Z');
      assert.equal(fechaSuscripcion('2026-12-29',false).toISOString(), '2026-12-29T05:00:00.000Z');
      assert.equal(fechaSuscripcion('2026-12-29T00:00:00.000Z').toISOString(), '2026-12-30T04:59:59.999Z');
      assert.equal(fechaCivilEC(fechaSuscripcion('2026-12-29')), '2026-12-29');
      assert.equal(sumarMesesEC('2027-01-31T15:00Z',1).toISOString(),'2027-03-01T04:59:59.999Z');
      assert.equal(sumarMesesEC('2028-02-29T15:00Z',12).toISOString(),'2029-03-01T04:59:59.999Z');
      assert.throws(() => fechaSuscripcion('2026-02-30'));
    } finally { if (previo === undefined) delete process.env.TZ; else process.env.TZ = previo; }
  }
});

test('distingue cuenta normal, vencida, prueba y suspensión; master manda al renovar', () => {
  const ahora=new Date('2026-12-30T05:00Z');
  assert.equal(estadoAcceso({estado:'activo',fechaVencimiento:'2026-12-29'},null,ahora).modo,'lectura');
  assert.equal(estadoAcceso({estado:'activo',fechaVencimiento:'2026-12-29'},null,new Date('2026-12-30T04:59:59.999Z')).modo,'normal');
  assert.equal(estadoAcceso({estado:'vencido'},null,ahora).modo,'lectura');
  assert.equal(estadoAcceso({estado:'suspendido',esTrial:true,trialExpiresAt:'2020-01-01'},null,ahora).modo,'suspendido');
  assert.equal(estadoAcceso(null,{esTrial:true,trialExpiresAt:'2026-12-29'},ahora).modo,'lectura');
  assert.equal(estadoAcceso({estado:'activo',fechaVencimiento:'2027-01-31'},{esTrial:true,trialExpiresAt:'2020-01-01'},ahora).modo,'normal');
});

test('HTTP: admite consultas y excepciones; GET/POST nuevos no heredan permisos',async(t)=>{
  const app=express(); let tenant={estado:'vencido'}; let escrituras=0;
  app.use((req,_res,next)=>{req.tenant=tenant;next();});
  app.use(vigilarAccesoSuscripcion);
  app.get('/api/facturas/ruta-futura', (_req,res)=>{escrituras++;res.json({});});
  const router=express.Router();
  router.get('/nuevo-peligroso',(_req,res)=>{escrituras++;res.json({});});
  router.get('/:id',(_req,res)=>res.json({lectura:soloLecturaActual()}));
  router.post('/',(_req,res)=>{escrituras++;res.json({});});
  montarApi(app,'/api/facturas',router);
  const auth=express.Router(); auth.post('/login',(_req,res)=>res.json({success:true}));
  auth.post('/cambiar-password',(_req,res)=>res.json({success:true}));
  montarApi(app,'/api/auth',auth);
  const publicas=express.Router(); publicas.get('/sri/:identificacion',(_req,res)=>{res.json({});});
  montarApi(app,'/api/clientes',publicas);
  const s=app.listen(0);t.after(()=>new Promise(r=>s.close(r)));
  const pedir=async(url,method='GET')=>fetch(`http://127.0.0.1:${s.address().port}/api${url}`,{method});
  let r=await pedir('/facturas/1');assert.equal(r.status,200);assert.equal((await r.json()).lectura,true);
  for(const [url,method] of [['/facturas/nuevo-peligroso','GET'],['/facturas/ruta-futura','GET'],['/facturas','POST'],['/facturas/1/nueva','GET'],['/clientes/sri/123','GET']]){
    r=await pedir(url,method);assert.equal(r.status,402,url);assert.equal((await r.json()).codigo,'SOLO_LECTURA');
  }
  assert.equal((await pedir('/clientes/sri/123?guardar=0')).status,200);
  assert.equal((await pedir('/auth/login','POST')).status,200);
  assert.equal((await pedir('/auth/cambiar-password','POST')).status,200);
  assert.equal(escrituras,0);
  tenant={estado:'suspendido'};assert.equal((await pedir('/facturas/1')).status,402);assert.equal((await pedir('/auth/login','POST')).status,402);
  tenant={estado:'activo'};assert.equal((await pedir('/facturas','POST')).status,200);assert.equal(escrituras,1);
});
