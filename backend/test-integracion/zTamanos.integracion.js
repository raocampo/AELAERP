const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const prisma = require('../config/prisma');
const app = require('../app');

test('las cuatro importaciones rechazan archivos mayores de 10 MB con sesión real', async (t) => {
  assert.match(new URL(process.env.DATABASE_URL || '').pathname, /(^|_)(ci|test|integracion)(_|$)/i);
  const empresa=await prisma.empresas.create({data:{ruc:'1790000000041',razonSocial:'CARGAS CI'}});
  await prisma.configuracion_sistema.create({data:{empresaId:empresa.id,tipoSistema:'pro'}});
  const u=await prisma.usuarios.create({data:{nombre:'Cargas CI',username:'cargas_ci',email:'cargas@ci.local',password:'sin-uso',rol:'admin',empresaId:empresa.id}});
  const token=jwt.sign({id:u.id,empresaId:empresa.id,rol:'admin',tenantSlug:null},process.env.JWT_SECRET);
  const server=app.listen(0);t.after(async()=>{await new Promise(resolve=>server.close(resolve));await prisma.$disconnect();});
  for(const ruta of ['/compras/importar/preview','/cxc/cobros/importar','/productos/importacion/excel','/retenciones-recibidas/importar/preview']) {
    const form=new FormData();form.append('archivo',new Blob([Buffer.alloc(10*1024*1024+1)]),'archivo.xlsx');
    const r=await fetch(`http://127.0.0.1:${server.address().port}/api${ruta}`,{method:'POST',headers:{Authorization:`Bearer ${token}`},body:form});
    assert.equal(r.status,413,ruta);assert.match((await r.json()).mensaje,/tamaño máximo/);
  }
  assert.equal(await prisma.facturas_compra.count({where:{empresaId:empresa.id}}),0);
  assert.equal(await prisma.productos_servicios.count({where:{empresaId:empresa.id}}),0);
});
