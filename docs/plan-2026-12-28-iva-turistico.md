# IVA turístico — revisión y plan del 28-dic-2026

**Estado:** implementado y probado; commit y push a `main` autorizados por el
usuario el 28-dic. Pendiente comprobar el despliegue, la migración y el APK.
Pruebas: 525 backend, 104 frontend y 10 de integración con PostgreSQL; lint,
build web y TypeScript de la app correctos. No se emitieron comprobantes
reales al SRI ni se modificó una base de producción.

## Hallazgo

Compras importa el 8% pero lo agrupa en `subtotal12`. Facturación rechaza
el 8%; el generador XML no tiene su código ni base. RIDE, declaraciones y
algunos resúmenes asumen 12/15%. Hace falta soporte de extremo a extremo.

## Fuentes oficiales consultadas

- [SRI: beneficios turísticos](https://www.sri.gob.ec/nl-BE/beneficios-tributarios-para-el-sector-turistico): requisitos, código de porcentaje 8 y excepción de boletos aéreos. Parte del texto usa la tarifa general histórica del 12%; no trasladarla al IVA general actual.
- [SRI: Carnaval 2026, DE 304](https://www.sri.gob.ec/detalle-noticias?idnoticia=1267&marquesina=1): 14–17 de febrero; catastro, Registro de Turismo y LUAF por actividad.
- [SRI: DE 391](https://www.sri.gob.ec/detalle-noticias?idnoticia=1296&marquesina=1): 23–25 de mayo de 2026, reducción del 15% al 8%.
- [Registro Oficial: DE 271](https://www.registroficial.gob.ec/segundo-suplemento-no-195/), [348](https://www.registroficial.gob.ec/segundo-suplemento-no-256/), [368](https://www.registroficial.gob.ec/cuarto-suplemento-no-274/), [391](https://www.registroficial.gob.ec/septimo-suplemento-no-290/), [465](https://www.registroficial.gob.ec/quinto-suplemento-al-registro-oficial-no-341/), [513](https://www.registroficial.gob.ec/octavo-suplemento-no-380/) y [526](https://www.registroficial.gob.ec/sexto-suplemento-no-401/): períodos expresos, incorporados con sus fuentes a `backend/data/ivaTuristico.json`.
- [Corte Constitucional, sentencia 94-25-IN/26](https://esacc.corteconstitucional.gob.ec/storage/api/v1/10_DWL_FL/e2NhcnBldGE6J3RyYW1pdGUnLCB1dWlkOiczNDA0NjlmOS0wNjMwLTRlNzctODA0MC00ZTBmMzQwM2YzODYucGRmJ30%3D): apartado de la Disposición Reformatoria Segunda (reforma que eliminó el límite de 12 días) y decisión (inconstitucionalidad con efectos a futuro). No invalidar retrospectivamente los períodos decretados de 2026 ni activar todos los feriados futuros.
- [SRI: ficha técnica vigente](https://www.sri.gob.ec/facturacion-electronica): la página consultada anuncia versión 2.35, diciembre 2026. El código del IVA diferenciado también consta expresamente en la página oficial de beneficios turísticos.
- [SRI: guía de llenado del IVA](https://www.sri.gob.ec/o/sri-portlet-biblioteca-alfresco-internet/descargar/e084fae5-9677-450c-8161-21e7c3a9f65b/Gu%25C3%25ADa%2520para%2520el%2520llenado%2520del%2520Formulario%2520Impuesto%2520al%2520Valor%2520Agregado%2520IVA.PDF) y [guía XML/JSON del formulario](https://www.sri.gob.ec/o/sri-portlet-biblioteca-alfresco-internet/descargar/1b20cf89-181d-4cff-b394-8c1f657b82bd/Gu%C3%ADa%20para%20el%20llenado%20de%20XML%20y%20JSON%20formulario%20IVA.pdf): tarifa variable de ventas en 410/420/430, compras en 530/533/534 y selección del decreto en 203.

### Aclaración del 12%

El usuario precisó que su duda era sobre el IVA turístico, no sobre el IVA
general. No se encontró un decreto que fije IVA turístico del 12% en las
fuentes oficiales consultadas. Los decretos verificados fijan el 8%. La
sentencia reciente afecta el límite de **12 días al año**, no crea una tarifa
del 12%. La página antigua de beneficios del SRI también conserva referencias
a la antigua tarifa general del 12%; no confundirlas con la tarifa actual.
El 12% histórico sigue disponible para sus documentos antiguos, sin habilitarlo
como tarifa turística de una factura nueva en 2026.

## Reglas de implementación

1. Calendario explícito por decreto, sin inferir el beneficio del calendario
   laboral. Ninguna fecha de 2027 habilitada sin verificar su decreto.
2. Registro y LUAF vigentes por establecimiento/actividad, configurados por
   quien tiene permiso de administrar el sistema. Desactivado por defecto.
3. Clasificación explícita de los servicios del catálogo. No convertir toda
   la mercadería del restaurante o de una empresa al 8%. Validación en API,
   antes de reservar secuencial o registrar movimientos, para cualquier cliente.
4. Selección del 8% en la venta elegible, con importes visibles antes de
   cobrar. Para vuelos, fecha de prestación explícita; para los demás,
   fecha de emisión/prestación coincidentes según la regla del SRI.
5. Base de 8% separada, código XML 8, notas de crédito conservando la tarifa
   original, compras sin validar las habilitaciones del emisor como propias,
   RIDE/ticket y resúmenes que distingan la tarifa reducida.
6. Migración aditiva e idempotente, incluida en `applySchemaFixes.js`, y
   pruebas de fechas límite, permisos, empresa/establecimiento, importes,
   XML, reportes y devoluciones. No ejecutar migraciones en producción.

## Qué quedó implementado

- Calendario único en backend, entregado a web/app por la configuración de
  la empresa. Ocho períodos de 2026 con sus decretos y enlaces oficiales.
- Configuración del Sistema → **IVA turístico**: habilitaciones por código
  de establecimiento, fechas y actividades. No se comprueba automáticamente
  la autenticidad del Registro/LUAF en el catastro externo; el administrador
  debe verificar los documentos antes de habilitarlo.
- Productos → **Actividad turística**: clasificación explícita. La tarifa
  habitual se conserva en 15%; en la venta elegible se puede seleccionar 8%.
  No se convierten globalmente mercancías, servicios a 0% o materiales al 5%.
- Factura/POS web y app 1.2.7: selección por línea, totales visibles antes
  de cobrar y control de fecha/establecimiento. En la app POS se selecciona
  al cobrar; en nueva factura se selecciona en cada línea. Transporte aéreo
  permite indicar la fecha del vuelo.
- API: valida con el catálogo y configuración de la BD del tenant antes de
  reservar secuencial; no confía en una clasificación enviada en el request.
  Guarda en el detalle la referencia al decreto y habilitación utilizada.
- Base `subtotal8` separada en facturas y compras; código XML 8, compras
  manuales/XML/históricas, conciliación, CSV/Excel, RIDE y recibo térmico.
  El menú QR calcula el precio final con 8% en el local/fecha elegibles.
- Notas de crédito conservan el 8% del documento original aun cuando se
  emitan fuera del feriado. ATS incluye su base en las gravadas y su talón
  distingue la tarifa. F104 calcula bases netas y casilleros de tarifa variable.
- Se verificó en PostgreSQL una factura mixta de base 100 al 8% y 100 al 15%
  (total 223), NC de base 25 al 8% (IVA 2), ATS, F104, RIDE/recibo y repetición
  de la migración. Las pruebas de fechas cubren los extremos de cada decreto.

## Activación y pendientes concretos

1. Publicar el cambio y verificar la migración
   `20270101000000_iva_turistico`, el cliente Prisma y todos los tenants.
   Seguir el procedimiento de respaldo/migración del proyecto.
2. Configurar solo habilitaciones comprobadas en el catastro, con Registro,
   LUAF y actividades cubiertas para cada establecimiento. Clasificar los
   servicios del catálogo; después refrescar la sesión de la app si estaba
   abierta, para cargar la configuración y clasificación actualizadas.
3. Confirmar con el contador los registros reales y probar durante un período
   autorizado. No retrofechar una factura de producción para ensayar el 8%:
   los períodos pasados se prueban mediante integración o importación histórica.
4. No se habilitaron Navidad 2026 ni fechas de 2027 por suponer que son
   feriados. Incorporar nuevos decretos después de comprobar fechas, tarifa
   y alcance territorial. Para años futuros, revisar también el límite anual.
5. Compras antiguas: la migración mueve a `subtotal8` bases antes agrupadas
   en `subtotal12`, manteniendo la suma de bases y los importes. Si solo hay
   8%, conserva la base de cabecera aunque difiera centavos de las líneas;
   si mezcla 8/12/14, solo la reclasifica cuando las bases cuadran exactamente.
   Las mezclas dudosas quedan para «Conciliar con XML» y revisión contable.
6. Ventas históricas importadas antes de este cambio pueden haber perdido
   la identificación del 8% en sus detalles. Revisar el XML original antes
   de corregirlas; no se ejecuta una reparación por inferencia de porcentajes.

Los tipos locales de Expo estaban desactualizados (faltaban rutas ya
existentes de Taller/lector). Se regeneraron con el generador instalado;
`tsc --noEmit` pasó sin modificar esas pantallas. El APK 1.2.7 aún debe
compilarse/publicarse mediante el flujo habitual del proyecto.

## Pendientes anteriores que continúan

- Comprobar en producción la compra con nota de venta (`c4774a4`).
- Tabla IR 2027, canasta básica 2027 y validaciones con el contador.
- App/terminales, sucursal 002, menú QR, impresión, Equipos y modo sin conexión.
- Conciliación histórica de compras y Buzón SRI en Railway.
- Tienda, precios de firma y correo institucional: decisiones del usuario.

La lista completa sigue en `estado-proyecto.md`. Este plan no autoriza
implementar los otros módulos pendientes.
