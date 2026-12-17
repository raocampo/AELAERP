# Portada de la página web con aspecto empresarial (2026-12-17)

## Origen

El usuario pidió revisar si la portada (`landing/index.html`) debía
mejorarse para verse como una página empresarial, a partir del análisis de
fiscalbase.io. Se rediseñó con identidad propia de AELA: mismos colores
(violeta y cian), misma letra (Inter) y mismos textos de planes y precios,
sin copiar el diseño ni los textos de Fiscalbase.

## Diagnóstico de la portada anterior

- La portada era solo texto centrado y no mostraba el producto.
- Los íconos eran emojis, que se ven informales y cambian según el equipo.
- El distintivo decía "Actualizado 2025".
- Los planes eran 6 tarjetas: Medium y Pro ("Consultar") quedaban sueltas
  en una segunda fila y había dos tarjetas destacadas.
- La sección "Tecnología" (React, Prisma, JWT…) no le dice nada a un
  cliente.
- No se mencionaba el asistente IA, la seguridad ni cómo empezar, y no
  había preguntas frecuentes.
- El formulario de contacto usaba `mailto:info@aela.ec`, un dominio que no
  existe. Además mostraba "Solicitud enviada" aunque nada se enviara.
- Error en `main.js`: el enlace activo del menú se pintaba casi blanco
  (`#f1f0ff`) sobre el fondo blanco y no se leía.
- La dirección canónica de la página no estaba definida.

## Cambios

- **Portada a dos columnas**: título, botones "Crear cuenta gratis" y
  "Solicitar una demo", y tres garantías: Lite gratis, 15 días de prueba e
  instalación incluida.
  - Junto al texto, una ilustración del panel con **datos de ejemplo**
    ("Comercial Ejemplo S.A.") y dos tarjetas flotantes: asistente IA y
    comprobante autorizado.
  - Debajo, una franja con: comprobantes SRI, firma .p12, ATS y 104, y
    funcionamiento sin internet.
- **Secciones nuevas**:
  - Soluciones: comercios, PYMEs y contadores.
  - Asistente IA, con una conversación de ejemplo y lo que el asistente
    garantiza: confirmación, permisos y auditoría.
  - Cómo empezar en 3 pasos.
  - Seguridad.
  - Preguntas frecuentes (`<details>`).
  - Llamado final.
- **Seguridad**: solo se afirma lo que el sistema hace, y se comprobó en el
  código:
  - base de datos propia por empresa (`provisionarTenant.js`);
  - contraseñas con bcrypt;
  - roles y permisos;
  - auditoría (`utils/auditoria.js`).
- **Planes**:
  - Los precios y textos no cambiaron.
  - Lite, Esencial, Negocio y Completo quedan en una fila; Negocio lleva la
    cinta "Recomendado".
  - Medium y Pro se conservan (enlaces `registro.html?plan=medium|pro`) en un
    bloque "¿Prefieres probar antes? 15 días gratis, sin tarjeta".
  - El plan Contador Directo sigue igual.
- **Íconos**: los emojis se reemplazaron por íconos SVG de línea, definidos
  una sola vez al inicio de `index.html` (`<symbol id="i-...">`).
- **Formulario de contacto**:
  - Valida el nombre y el correo.
  - Al enviar, abre WhatsApp (+593 97 889 3520) con la solicitud ya
    redactada.
  - Ya no dice "enviada" cuando no lo está.
- **Menú**:
  - Nuevos enlaces Soluciones y Preguntas.
  - El enlace activo ahora se pinta violeta.
  - Por debajo de 1080 px se usa el menú de hamburguesa (en tableta el menú
    completo no cabía).
- **SEO**:
  - Dirección canónica y `og:url` con `https://aelaerp.corpsimtelec.com/`,
    el dominio real de la landing; `aela.corpsimtelec.com` es el sistema.
  - Se agregaron `og:locale` y datos estructurados `SoftwareApplication`.
- **Pie**: cuatro columnas (marca, Producto, Recursos, Empresa).

## Archivos

| Archivo | Qué cambió |
|---|---|
| `landing/index.html` | Reescrito. |
| `landing/inicio.css` | Nuevo; solo lo carga la portada, así que las demás páginas no cambian. |
| `landing/main.js` | Animaciones de los bloques nuevos, formulario por WhatsApp y color del enlace activo. |

Las demás páginas (registro, guías, herramientas, anular factura) **no
cambian**. Su menú sigue enlazando a `index.html#caracteristicas`, `#modulos`,
`#planes` y `#contacto`, y esas secciones siguen existiendo.

## Pruebas (Chrome sin ventana, puppeteer)

- Capturas en escritorio (1366 px), tableta (820 px, también con el menú
  abierto) y teléfono (390 px). La página de guías se revisó para confirmar
  que no cambió.
- Sin errores de JavaScript en la consola.
- Formulario:
  - vacío → "Escribe tu nombre.";
  - con datos → abre `wa.me/593978893520` con el texto completo, codificado
    correctamente (incluido "&").
- Todos los enlaces internos a secciones existen.

## Imagen para redes (og:image)

- `landing/og-aela.png`, PNG de 1200×630 (~190 KB), con el mismo diseño de
  la portada: logo, "Toda tu empresa, en un solo sistema" y el panel con
  datos de ejemplo.
- Etiquetas agregadas en index, herramientas, guías, guía de anulación y
  registro:
  - `og:image`, con la URL absoluta https://aelaerp.corpsimtelec.com/og-aela.png;
  - `og:image:width` y `og:image:height`;
  - `og:image:alt`;
  - `og:site_name`;
  - `twitter:card` = `summary_large_image`.
- Para cambiarla: editar `scripts/og-imagen/og-aela.html` y ejecutar
  `node scripts/og-imagen/generar.js`, que usa el puppeteer de
  `backend/node_modules`.
- WhatsApp y Facebook guardan la vista previa en caché: tras cambiarla, usar
  el depurador de Facebook (Sharing Debugger → "Volver a extraer").

## Pendiente / ideas

- Cuando haya clientes que lo autoricen: testimonios o logos reales. No se
  inventaron.
- Si se quiere recibir las solicitudes por correo, hace falta un endpoint
  público en el backend que envíe el correo, con límite por IP.
