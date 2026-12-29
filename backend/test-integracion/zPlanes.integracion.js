const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { PrismaClient } = require('@prisma/client');
const prisma = require('../config/prisma');
const { capacidadesPlan, limitesPlan } = require('../utils/configuracionSistema');
const { checkLimiteFacturas, checkLimiteNotasVenta, checkLimiteProductos, checkLimiteUsuarios } = require('../middleware/edition');

test('límites reales, cupo combinado y consultas fallidas bloqueadas en PostgreSQL', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  let empresa=await prisma.empresas.create({data:{ruc:'1790000000051',razonSocial:'LIMITES CI',plan:'lite',factAnualesMax:1,maxUsuarios:1}});
  const base = prisma._globalClient;
  await base.$executeRawUnsafe('CREATE SCHEMA limites_fallo_ci');
  const url=new URL(process.env.DATABASE_URL);url.searchParams.set('schema','limites_fallo_ci');
  const sinTablas=new PrismaClient({datasources:{db:{url:url.toString()}}});
  const guards={factura:checkLimiteFacturas,nota:checkLimiteNotasVenta,producto:checkLimiteProductos,usuario:checkLimiteUsuarios};
  const app=express();
  app.get('/:modo/:accion', async (req,res,next)=>{
    req.empresa=await base.empresas.findUnique({where:{id:empresa.id}});
    req.prisma=req.params.modo==='fallo'?sinTablas:base;
    prisma.runWithClient(req.prisma,()=>guards[req.params.accion](req,res,next));
  },(req,res)=>res.json({ok:true,restantes:req.facturasRestantes}));
  const server=app.listen(0);t.after(async()=>{await new Promise(resolve=>server.close(resolve));await sinTablas.$disconnect();await prisma.$disconnect();});
  const enviar=(modo,accion)=>fetch(`http://127.0.0.1:${server.address().port}/${modo}/${accion}`);
  for(const accion of Object.keys(guards)) {
    assert.equal((await enviar('normal',accion)).status,200,accion);
    assert.equal((await enviar('fallo',accion)).status,503,accion);
  }
  const nota=await base.notas_venta.create({data:{empresaId:empresa.id,numeroNota:'001-001-000000001',secuencial:1,rucEmisor:empresa.ruc,razonSocialEmisor:empresa.razonSocial,tipoIdentificacion:'07',identificacion:'9999999999999',razonSocial:'CI',detalles:[],fechaEmision:new Date()}});
  for(const accion of ['factura','nota']) assert.equal((await enviar('normal',accion)).status,403,'El cupo incluye notas de venta');
  await base.notas_venta.update({where:{id:nota.id},data:{anulada:true}});
  assert.equal((await enviar('normal','factura')).status,200,'Anular libera cupo');
  await base.productos_servicios.createMany({data:Array.from({length:200},(_,i)=>({empresaId:empresa.id,codigoPrincipal:`LIM-${i}`,nombre:`Producto ${i}`,precioUnitario:1}))});
  assert.equal((await enviar('normal','producto')).status,403);
  await base.usuarios.create({data:{empresaId:empresa.id,nombre:'Límite',username:'limite_ci',email:'limite@ci.local',password:'sin-uso',rol:'admin'}});
  assert.equal((await enviar('normal','usuario')).status,403);
  empresa=await base.empresas.update({where:{id:empresa.id},data:{plan:'invalido',factAnualesMax:null,maxUsuarios:null}});
  for(const accion of Object.keys(guards)) assert.equal((await enviar('normal',accion)).status,403,accion);
  assert.ok(Object.values(capacidadesPlan('invalido')).every(v=>v===false));
  assert.deepEqual(limitesPlan('invalido'),{factAnualesMax:0,maxUsuarios:0});
});
