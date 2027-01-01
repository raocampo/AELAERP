# Propuestas de directorio y extensión

Estado: diseño para decisión del dueño. No se crean tablas maestras, no se
mueven clientes y no se instala ninguna extensión en esta entrega.

## Directorio general

1. Inventariar las fuentes, duplicados, identificaciones inválidas y uso de cada
   cliente. El informe sobre datos reales requiere permiso por empresa y una
   copia de seguridad antes de modificar la base. No se presume autorizado
   cargar la base histórica de origen no documentado.
2. Después de la aprobación: directorio y catastro en la maestra, con una clave
   única por tipo e identificación, origen, versión y empresa aportante. La
   ficha propia de cada empresa permanece en su base. La búsqueda exacta será
   propia → directorio general → catastro → consulta SRI → alta manual.
3. Compartir únicamente identificación, tipo, razón social, nombre comercial
   y dirección aprobados. Correos, teléfonos, saldos, compras, notas y precios
   permanecen en la empresa. Sin listado o exportación del directorio para
   tenants; consulta exacta, límite de solicitudes y trazabilidad.
4. Fuente SRI prevalece sobre alta manual, y esta sobre importación. No
   sobrescribir una fuente superior; mantener historial de correcciones.
   Verificar identificación y calidad antes de compartir; un aviso local de
   identificación dudosa no equivale a autorizar su incorporación global.
5. Piloto sin mover datos, carga única de catastro, altas confirmadas y, por
   último, informe de limpieza. No borrar clientes sin movimientos antes de
   revisar referencias, respaldar y recibir aprobación sobre el informe.

Antes del piloto, el responsable debe resolver procedencia, base legitimadora,
información a los titulares, conservación y atención de derechos. No se asume
que un aviso por sí solo autoriza compartir datos; la SPDP distingue la base
de tratamiento y el deber de informar en su
[consulta oficial de 2025](https://www.spdp.gob.ec/docs/consultas-absueltas/2025-2/oficio-n-spdp-ird-2025-0126-o/).
Esa revisión queda pendiente del responsable jurídico; no habilita una carga.

Aceptación: otra empresa no obtiene contactos ni movimientos; no hay búsquedas
masivas; se conserva la procedencia; una corrección se puede rastrear; una
caída de la maestra permite seguir usando los clientes propios.

## Extensión para comprobantes del SRI

El main actual ya permite pegar la lista del portal en Buzón. Conservar esa
alternativa como primera etapa. La extensión sería una ayuda opcional que
lee únicamente la página de comprobantes que el usuario decida enviar.

Propuesta técnica: Manifest V3, activación mediante clic, permisos mínimos y
orígenes exactos. `activeTab` concede acceso temporal tras una acción del
usuario, según la [documentación de Chrome](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab).
No pedir acceso a todas las páginas, cookies, contraseñas ni tráfico global.

El usuario inicia sesión y resuelve los desafíos del portal. La extensión no
lee campos de acceso, almacena contraseñas ni resuelve CAPTCHA. Extrae solo
filas de comprobantes seleccionadas y muestra una vista previa con empresa,
tipo, número, fecha y clave de acceso antes de confirmar. El envío a AELA usa
un identificador temporal, con empresa y usuario verificados en el servidor;
se rechazan otras empresas, duplicados y sesiones vencidas.

No persistir claves de acceso o tokens en almacenamiento sincronizado. Chrome
advierte que el almacenamiento de extensiones no está cifrado en su
[guía de privacidad](https://developer.chrome.com/docs/extensions/develop/security-privacy/user-privacy).
Cancelar borra el lote de memoria; la desconexión invalida el identificador.
No se descargan ni importan datos sin confirmación y no se registran claves
completas en diagnósticos.

Etapas: prototipo con HTML ficticio, revisión de permisos y flujo de usuario,
prueba supervisada autorizada y, finalmente, publicación de la extensión por
su responsable. Un cambio del portal debe detener la lectura con un mensaje
claro, sin enviar columnas mal identificadas. No se ha probado una sesión real
del SRI ni se ha implementado la extensión.
