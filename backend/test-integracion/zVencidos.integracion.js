const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Client } = require('pg');
const { PrismaClient: MasterClient } = require('@prisma/client-master');
const prisma = require('../config/prisma');
const { invalidarCacheTenant } = require('../middleware/tenant');
const { crearToken } = require('../utils/mcpTokens');
const { corregirBase } = require('../scripts/corregirFechasSuscripcion');
const app = require('../app');

test('cuentas vencidas: consultas, sesión, renovación, canales y fechas en PostgreSQL', { timeout: 90000 }, async (t) => {
  const url = new URL(process.env.DATABASE_URL);
  assert.match(url.pathname,/(^|_)(ci|test|integracion)(_|$)/i);
  execFileSync(process.execPath,['scripts/migrateMaster.js'],{cwd:path.join(__dirname,'..'),env:{...process.env,DATABASE_MASTER_URL:url.toString()},stdio:'pipe'});
  const masterUrl=new URL(url);masterUrl.searchParams.set('schema','aela_master');
  process.env.DATABASE_MASTER_URL=masterUrl.toString();
  process.env.SUPER_ADMIN_KEY='super-admin-ci-sin-valor-real';
  const master=new MasterClient({datasources:{db:{url:masterUrl.toString()}}});
  const externo = { firma:0, envio:0, correo:0 };
  const sri=require('../utils/sri'),email=require('../utils/email');
  for(const method of ['firmarXML','enviarComprobanteSRI','autorizarComprobanteSRI']) t.mock.method(sri,method,async()=>{externo[method==='firmarXML'?'firma':'envio']++;throw new Error('Servicios reales deshabilitados');});
  for(const method of ['enviarDocumentoFiscal','enviarAlertaSoporte'])t.mock.method(email,method,async()=>{externo.correo++;});
  t.mock.method(sri,'generarRIDEFactura',async(_f,_c,output)=>fs.writeFileSync(output,'%PDF-1.4\nCI de descarga\n%%EOF'));
  t.mock.method(sri,'generarReciboPOS',async(_f,_c,output)=>fs.writeFileSync(output,'%PDF-1.4\nCI recibo\n%%EOF'));
  const empresa=await prisma.empresas.create({data:{ruc:'1790000000951',razonSocial:'LECTURA CI',plan:'pro'}});
  const otra=await prisma.empresas.create({data:{ruc:'1790000000952',razonSocial:'OTRA CI',plan:'pro'}});
  const usuario=await prisma.usuarios.create({data:{empresaId:empresa.id,nombre:'Lectura CI',username:'lectura_ci',email:'lectura@ci.local',password:await bcrypt.hash('Prueba-ci-2026',10),rol:'admin'}});
  await prisma.configuracion_sri.create({data:{empresaId:empresa.id,ruc:empresa.ruc,razonSocial:empresa.razonSocial,dirMatriz:'Quito'}});
  const factura=await prisma.facturas.create({data:{empresaId:empresa.id,rucEmisor:empresa.ruc,razonSocialEmisor:empresa.razonSocial,detalles:[],pagos:[],numeroFactura:'099-099-000000951',secuencial:'000000951',establecimiento:'099',puntoEmision:'099',fechaEmision:new Date(),tipoIdentificacionComprador:'06',identificacionComprador:'LECTURA-CI',razonSocialComprador:'Cliente de prueba',importeTotal:10,estadoSri:'AUTORIZADO',claveAcceso:'95100'.padStart(49,'0'),xmlGenerado:'<factura-ci/>',xmlAutorizado:'<autorizacion-ci/>'}});
  const tenant=await master.tenants.create({data:{slug:'lectura-ci',plan:'pro',estado:'vencido',esTrial:false,fechaVencimiento:new Date('2020-01-01T00:00Z'),dbName:url.pathname.slice(1),dbHost:url.hostname,dbPort:Number(url.port||5432),dbUser:decodeURIComponent(url.username),dbPass:decodeURIComponent(url.password),brandConfig:{apiKey:'ext-ci-sin-valor-real'}}});
  const clave=await crearToken(prisma.getActiveClient(),{usuarioId:usuario.id,empresaId:empresa.id,nombre:'Lectura CI',tenantSlug:tenant.slug,permiteAcciones:true});
  const server=app.listen(0);
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));await master.$disconnect();const m=require('../config/prismaMaster').getPrismaMaster();if(m)await m.$disconnect();await require('../config/prismaTenant').removeTenantFromPool(tenant.slug);await prisma.$disconnect();});
  const base=`http://127.0.0.1:${server.address().port}/api`;
  let token;
  async function pedir(ruta,{method='GET',body,headers={},sinTenant=false}={}){
    const r=await fetch(base+ruta,{method,headers:{...(!sinTenant?{'X-Tenant-Slug':tenant.slug}:{}),...(token?{Authorization:`Bearer ${token}`}:{ }),'Content-Type':'application/json',...headers},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(12000)});
    const texto=await r.text();let json;try{json=JSON.parse(texto);}catch{}
    return {status:r.status,json,texto,headers:r.headers};
  }
  const login=await pedir('/auth/login',{method:'POST',body:{login:usuario.username,password:'Prueba-ci-2026'}});
  assert.equal(login.status,200,login.texto);token=login.json.token;
  const lectura=await pedir('/facturas');assert.equal(lectura.status,200,lectura.texto);assert.equal(lectura.headers.get('x-aela-acceso'),'lectura');
  const antes=await prisma.configuracion_sistema.count({where:{empresaId:empresa.id}});
  for(const ruta of ['/configuracion-sistema','/puntos-emision/activos','/cajas/activas','/cola-sri/estado','/health','/facturas/sin-correo','/operacion/stock-minimo','/operacion/primeros-pasos','/control-tributario',`/facturas/${factura.id}/pdf`,`/facturas/${factura.id}/xml`,`/facturas/${factura.id}/recibo`]){
    const r=await pedir(ruta);assert.equal(r.status,200,`${ruta}: ${r.texto.slice(0,160)}`);
  }
  assert.equal(await prisma.configuracion_sistema.count({where:{empresaId:empresa.id}}),antes,'la consulta no crea configuración');
  assert.equal(await prisma.puntos_emision.count({where:{empresaId:empresa.id}}),0);
  assert.equal(await prisma.cajas.count({where:{empresaId:empresa.id}}),0);
  const correoBloqueado = await pedir(`/facturas/${factura.id}/reenviar-correo`, { method: 'POST', body: { email: 'prueba@example.invalid' } });
  assert.equal(correoBloqueado.status, 402); assert.equal(correoBloqueado.json.codigo, 'SOLO_LECTURA');
  assert.equal((await pedir('/comprobantes-publicos/buscar',{method:'POST',body:{identificacion:'LECTURA-CI',numeroFactura:factura.numeroFactura}})).status,200);
  const cliente={tipoIdentificacion:'06',identificacion:'CLIENTE-LECTURA',razonSocial:'Cliente de prueba'};
  for(const [ruta,method] of [['/clientes','POST'],['/facturas','POST'],[`/facturas/${factura.id}/reenviar`,'POST'],[`/facturas/${factura.id}/enviar-email`,'POST'],[`/facturas/${factura.id}/anular`,'POST'],['/buzon/consultar','POST'],['/clientes/sri/1790000000001','GET']]){
    const r=await pedir(ruta,{method,body:method==='GET'?undefined:cliente});assert.equal(r.status,402,ruta);assert.equal(r.json.codigo,'SOLO_LECTURA');
  }
  const cambiar=await pedir('/auth/cambiar-empresa',{method:'POST',body:{empresaId:otra.id}});assert.equal(cambiar.status,200,cambiar.texto);
  const password=await pedir('/auth/cambiar-password',{method:'POST',body:{passwordActual:'Prueba-ci-2026',passwordNuevo:'Nueva-ci-2026'}});assert.equal(password.status,200,password.texto);
  assert.ok(await bcrypt.compare('Nueva-ci-2026',(await prisma.usuarios.findUnique({where:{id:usuario.id}})).password));
  const renovar=await pedir('/suscripcion-pago/transferencia',{method:'POST',body:{plan:'pro',periodo:'mensual',referencia:'SOLO-PRUEBA-NO-PAGO'}});assert.equal(renovar.status,201,renovar.texto);
  const extHeaders={'X-API-Key':'ext-ci-sin-valor-real'};
  assert.equal((await pedir('/ext/v1/facturas/verificar',{method:'POST',body:{clavesAcceso:[factura.claveAcceso]},headers:extHeaders,sinTenant:true})).status,200);
  assert.equal((await pedir('/ext/v1/clientes',{method:'POST',body:cliente,headers:extHeaders,sinTenant:true})).status,402);
  const mcpHeaders={Authorization:`Bearer ${clave.token}`};
  const consultaMcp=await pedir('/mcp',{method:'POST',sinTenant:true,headers:mcpHeaders,body:{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'info_empresa',arguments:{}}}});assert.equal(consultaMcp.status,200,consultaMcp.texto);
  const accionMcp=await pedir('/mcp',{method:'POST',sinTenant:true,headers:mcpHeaders,body:{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'preparar_proforma',arguments:{}}}});assert.equal(accionMcp.status,402,accionMcp.texto);
  const enlace=require('../utils/taller').crearEnlaceFotos({db:prisma.getActiveClient(),empresaId:empresa.id,ordenId:1,usuarioId:usuario.id,tenantSlug:tenant.slug});
  assert.equal((await pedir(`/taller-celular/t/${enlace.token}/fotos`,{sinTenant:true,method:'POST',body:{}})).status,402,'el token del enlace también comprueba su tenant');
  const sesionLector=require('../utils/lectorRemoto').crearSesion(`${tenant.slug}:${usuario.id}`,{db:prisma.getActiveClient(),empresaId:empresa.id,tenantSlug:tenant.slug});
  assert.equal((await pedir(`/lector-remoto/t/${sesionLector.token}/codigos`,{sinTenant:true,method:'POST',body:{codigo:'123'}})).status,402);
  assert.equal(sesionLector.secuencia,0);
  assert.deepEqual(externo,{firma:0,envio:0,correo:0});
  const actualizar=await pedir(`/super-admin/tenants/${tenant.id}`,{method:'PUT',sinTenant:true,headers:{Authorization:`Bearer ${process.env.SUPER_ADMIN_KEY}`},body:{fechaVencimiento:'2030-12-31'}});assert.equal(actualizar.status,200,actualizar.texto);
  assert.equal(actualizar.json.data.fechaVencimiento,'2031-01-01T04:59:59.999Z');
  assert.equal((await pedir('/clientes',{method:'POST',body:cliente})).status,201,'renovación aplica sin reiniciar ni cerrar sesión');
  await master.tenants.update({where:{id:tenant.id},data:{estado:'suspendido'}});invalidarCacheTenant(tenant.slug);
  assert.equal((await pedir('/facturas')).status,402);
  assert.equal((await pedir('/auth/login',{method:'POST',body:{login:usuario.username,password:'Nueva-ci-2026'}})).status,402);
  assert.equal((await pedir('/ext/v1/status',{sinTenant:true,headers:extHeaders})).status,402);
  assert.equal((await pedir('/mcp',{sinTenant:true,method:'POST',headers:mcpHeaders,body:{jsonrpc:'2.0',id:3,method:'ping'}})).status,402);
  assert.equal((await pedir(`/taller-celular/t/${enlace.token}`,{sinTenant:true})).status,402);
  const fechaSuspendida=await pedir(`/super-admin/tenants/${tenant.id}`,{method:'PUT',sinTenant:true,headers:{Authorization:`Bearer ${process.env.SUPER_ADMIN_KEY}`},body:{fechaVencimiento:'2031-12-31'}});
  assert.equal(fechaSuspendida.status,200,fechaSuspendida.texto);assert.equal(fechaSuspendida.json.data.estado,'suspendido','una fecha futura no levanta la suspensión');
  // Modo monoinstancia: la prueba por empresa también permite leer y bloquea escribir.
  token=jwt.sign({id:usuario.id,empresaId:empresa.id,rol:'admin',tenantSlug:null},process.env.JWT_SECRET);
  await prisma.empresas.update({where:{id:empresa.id},data:{esTrial:true,trialExpiresAt:new Date('2020-01-01T00:00Z')}});
  assert.equal((await pedir('/facturas',{sinTenant:true})).status,200);
  assert.equal((await pedir('/clientes',{sinTenant:true,method:'POST',body:{...cliente,identificacion:'OTRO-CI'}})).status,402);
  assert.equal((await pedir(`/menu-publico/${empresa.id}/llamar-mesero`,{sinTenant:true,method:'POST',body:{mesaId:1}})).status,402);
  // Corrección de fechas históricas: dry-run no escribe, aplica conserva copia y reejecutar no desplaza otra vez.
  const pg=new Client({connectionString:url.toString()});await pg.connect();
  try {
    const propuesta=await corregirBase(pg,{aplicar:false});assert.ok(propuesta.some(c=>c.tabla==='empresas'&&c.id===empresa.id));
    const cambios=await corregirBase(pg,{aplicar:true});assert.ok(cambios.length>0);
    assert.deepEqual(await corregirBase(pg,{aplicar:true}),[]);
    assert.equal((await prisma.empresas.findUnique({where:{id:empresa.id}})).trialExpiresAt.toISOString(),'2020-01-02T04:59:59.999Z');
    const respaldo=await pg.query('SELECT * FROM aela_fechas_suscripcion_respaldo WHERE tabla=$1 AND id=$2',['empresas',empresa.id]);assert.ok(respaldo.rows.length);
    await master.tenants.update({where:{id:tenant.id},data:{fechaActivacion:new Date('2026-12-29T00:00Z'),trialExpiresAt:new Date('2026-12-29T00:00Z')}});
    assert.ok((await corregirBase(pg,{schema:'aela_master',aplicar:true})).length>=2);
    const corregido=await master.tenants.findUnique({where:{id:tenant.id}});
    assert.equal(corregido.fechaActivacion.toISOString(),'2026-12-29T05:00:00.000Z');
    assert.equal(corregido.trialExpiresAt.toISOString(),'2026-12-30T04:59:59.999Z');
    assert.deepEqual(await corregirBase(pg,{schema:'aela_master',aplicar:true}),[]);
  } finally {await pg.end();}
});
