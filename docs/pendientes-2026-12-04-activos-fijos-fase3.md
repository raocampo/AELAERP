# Activos Fijos — fase 3: operación — 2026-12-04

Continuación de `pendientes-2026-12-03-activos-fijos.md` y
`pendientes-2026-12-03-activos-fijos-pro.md`. Las fases anteriores cubren la
parte contable (depreciación, ajustes y bajas). Esta fase cubre la **gestión
física del bien**.

Se tomaron ideas del proyecto **SVEHCSA** (sistema de hoja de vida y
mantenimiento de equipos del HCSA): hoja de vida, órdenes y planes de
mantenimiento, fichas técnicas por tipo de equipo y actas. Se adaptaron al
modelo multi-tenant de AELA y se integraron con la contabilidad. No se copió
código: SVEHCSA usa NestJS y Next.js.

## Implementado

1. **Ficha técnica por categoría**
   - Cada categoría define sus campos (`camposFicha`: texto, número, fecha o
     lista de opciones), con un editor en "Editar categoría".
   - Las categorías predeterminadas traen campos sugeridos: cómputo
     (procesador, RAM, IP…), vehículos (placa, motor, chasis, matrícula…),
     maquinaria, muebles, edificios y terrenos. Volver a pulsar "Crear
     categorías predeterminadas" los agrega a las categorías existentes que
     no tienen campos.
   - En el activo se guardan las especificaciones validadas según la
     categoría, la condición física (nuevo, bueno, regular, malo,
     inservible) y la garantía. Estos datos se pueden editar aunque el
     activo tenga movimientos contables.
2. **Fotos y documentos** (`activos_fijos_adjuntos`)
   - JPG, PNG o WEBP para fotos; PDF o imagen para documentos.
   - Hasta 3 MB por archivo y 15 por activo, guardados en la base de datos
     del tenant.
   - Una foto se marca como principal y aparece en la hoja de vida.
3. **Mantenimiento** (`activos_fijos_mantenimientos`, numeración `MT-#####`)
   - Órdenes preventivas, correctivas o de inspección: programado → en
     proceso → completado o cancelado.
   - Al completar una orden se registran el resultado, el trabajo realizado
     y el costo real. Opcionalmente genera el asiento: Debe gasto (con el
     centro de costo del activo) / Haber contrapartida.
   - **Plan preventivo**: frecuencia en meses por activo. Al completar un
     preventivo, el próximo mantenimiento se reprograma solo. Si el resultado
     es "fuera de servicio", el activo pasa a condición "Malo".
   - **Alertas a 30 días**: preventivos por plan, órdenes vencidas y
     garantías por vencer. Aparecen como aviso en el hub y en la pestaña
     Mantenimiento, con el botón "Programar".
4. **Toma física de inventario** (`activos_fijos_tomas`, numeración
   `TF-#####`)
   - Se abre con una foto de los activos vigentes; se puede filtrar por
     ubicación o categoría. Solo puede haber una toma abierta a la vez.
   - Se verifica leyendo el QR con un lector USB o la cámara, o escribiendo
     el código. Si se indica la ubicación donde se verifica y no coincide con
     la registrada, el activo queda "En otra ubicación". También se puede
     marcar a mano (encontrado, no encontrado, condición y observación).
   - Al cerrar la toma:
     - los pendientes pasan a "No encontrado";
     - los activos en otra ubicación se trasladan con historial y acta;
     - se actualiza la condición física de cada activo.
   - Los no encontrados quedan listados para que contabilidad decida la
     baja. Se puede exportar a Excel.
5. **Documentos PDF**
   - **Hoja de vida** del activo: datos, ficha técnica, foto, valores,
     mantenimientos, traslados y tomas.
   - **Etiquetas QR** en A4 (3×8), del activo o del listado filtrado. El QR
     abre `/activos-fijos?codigo=AF-00001` y el sistema lleva directo al
     detalle del activo.
   - **Acta de baja** de un activo dado de baja o vendido.
6. **Interfaz**
   - En el detalle del activo, paneles nuevos: ficha técnica, fotos y
     documentos, mantenimientos y tomas físicas.
   - Pestañas nuevas en el hub: "Mantenimiento" y "Toma física".
   - El componente se dividió en `activosFijosUtils.js`,
     `ActivosFijosComunes.jsx` y `ActivosFijosOperacion.jsx`.

## Base de datos

- Migración `20261204000000_activos_fijos_ficha_mantenimiento_tomas`
  (idempotente), incluida en `applySchemaFixes.js` para los tenants.
- Cambios en tablas existentes:
  - `activos_fijos_categorias`: campo nuevo `camposFicha`.
  - `activos_fijos`: campos nuevos `condicion`, `garantiaHasta`,
    `especificaciones`, `frecuenciaMantenimientoMeses` y
    `proximoMantenimiento`.
- Tablas nuevas: `activos_fijos_mantenimientos`, `activos_fijos_adjuntos`,
  `activos_fijos_tomas` y `activos_fijos_tomas_items`.

## Verificación

- Pruebas unitarias del backend: 282/282, incluidas las nuevas de
  `test/activosFijosOperacion.test.js`. Frontend: 31/31, lint sin errores y
  build correcto.
- PostgreSQL 17 temporal: `migrate deploy`, fixes aplicados dos veces y
  `migrate diff` sin diferencias.
- Integración HTTP completa: 37/37 verificaciones.
- PDFs revisados como imagen: cada uno ocupa 1 página.
- Interfaz revisada con capturas en Edge (escritorio y móvil) contra un
  backend de demostración.

## Pendiente / ideas

- Carga de fotos desde la cámara del celular (hoy se usa el selector de
  archivos, que en móvil ya ofrece la cámara).
- Lectura del QR con la cámara dentro del sistema, sin lector externo.
- Indicadores: costo de mantenimiento por activo y por año, y
  disponibilidad.
- Pendientes de las fases anteriores: el traslado del superávit en la baja
  y las ventas de activos en el F104 quedaron resueltos en
  `pendientes-2026-12-04-activos-venta-superavit.md`; sigue pendiente el
  impuesto diferido.
