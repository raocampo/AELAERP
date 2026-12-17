# Formulario de la web por correo y nuevos precios de los planes (2026-12-17)

## Pedido

1. Recibir por correo las solicitudes de demo del formulario de la página
   web. Hasta ahora abría WhatsApp con el texto ya redactado.
2. Cambiar los precios de los planes:

   | Plan | Antes | Ahora |
   |---|---|---|
   | Esencial | $25/mes | $35/mes |
   | Negocio | $45/mes | $55/mes |
   | Completo | $75/mes | $85/mes |

## Análisis

- **Dónde están los precios.** Esencial, Negocio y Completo solo existen en
  `landing/index.html`: tarjetas, enlaces de WhatsApp de cada plan y opciones
  del formulario. Los precios internos del sistema (`PRECIOS` en
  `backend/routes/suscripcionPago.js`) son de otros planes (lite, medium,
  pro) y **no se tocaron**. El Plan Contador Directo sigue en $35 al año.
- **Envío de correo.** Ya existía `utils/email.js` → `enviarConFallback`:
  primero la API de Resend y, si falla, Gmail SMTP. Es la misma vía de los
  correos de bienvenida.
- **IP de los visitantes.** El backend no tenía `trust proxy`. En Railway
  todas las peticiones llegan por el proxy, así que `req.ip` era la misma
  para todos los visitantes, y los límites por IP de las rutas públicas
  (herramientas, registro, comprobantes públicos, lector remoto) se
  compartían entre todos.

## Implementado

### Backend: `POST /api/contacto` (`routes/contactoPublico.js`)

Ruta pública, sin sesión y sin tenant.

- **Campos:**
  - nombre (obligatorio, máx. 120);
  - email (obligatorio, válido, máx. 160);
  - empresa (máx. 160);
  - telefono (solo dígitos y `+ ( ) - .`);
  - plan (máx. 80);
  - mensaje (máx. 2000).
- **Envío:** el correo va a `CONTACTO_DESTINO` (por defecto
  `ventas@corpsimtelec.com`), con **Responder a = correo del visitante**.
  Así ventas contesta directamente.
- **Protecciones:**
  - Al visitante **no** se le envía nada, para que el formulario no sirva
    para mandar correos a direcciones ajenas.
  - Campo trampa `sitio_web`, oculto en la página. Si llega lleno, se
    responde OK y no se envía nada.
  - Límite de 5 solicitudes por IP cada 10 minutos, y tope general de 100
    por hora.
  - Los campos cortos quedan en una sola línea, lo que evita inyectar
    cabeceras de correo. El HTML del correo va escapado.
- **Respuestas:**
  - 200 `{ok:true}`;
  - 400 con el error de validación;
  - 429 por el límite;
  - 502 si falla el envío, con un mensaje que invita a escribir por WhatsApp.
- No se guarda nada en la base de datos.

### Otros cambios en el backend

- `utils/email.js`: la API de Resend ahora recibe `replyTo` (como
  `reply_to`). Nodemailer ya lo aceptaba.
- `app.js`: `app.set('trust proxy', 1)`, para que `req.ip` sea la IP real
  del visitante en todas las rutas públicas.
- `.env.example`: nueva variable `CONTACTO_DESTINO`. Si no se define en
  Railway, se usa `ventas@corpsimtelec.com`.

### Página web

- El formulario envía la solicitud a la API. Si todo va bien, se reemplaza
  por "¡Recibimos tu solicitud!", con un botón para enviar otra.
- Si el servidor falla o no responde, aparece el error con el enlace
  "Enviar por WhatsApp" y el mensaje ya redactado. El enlace WhatsApp del pie
  del formulario también lo arma.
- Los precios nuevos están en las tarjetas, en los enlaces de WhatsApp de
  cada plan y en las opciones del formulario.
- La versión de los archivos subió a `inicio.css?v=2` y `main.js?v=3`, para
  que los navegadores no usen la copia guardada.

## Pruebas

- **`backend/test/contactoPublico.test.js` (7 pruebas, correo simulado):**
  - una solicitud válida envía un solo correo a ventas, con Responder a = el
    visitante y el HTML escapado;
  - datos inválidos dan 400 sin enviar;
  - no se pueden inyectar cabeceras;
  - con el campo trampa lleno responde OK sin enviar;
  - la sexta solicitud desde la misma IP da 429, y otra IP sigue pudiendo
    enviar. Esto también confirma que `trust proxy` funciona;
  - si el correo falla, responde 502;
  - los textos largos se recortan.
- **Suite completa del backend:** 333/333.
- **Navegador real (Chrome sin ventana) contra el backend local, con correo
  simulado:**
  - el envío muestra el mensaje de éxito y el correo simulado llega a ventas
    con Responder a del visitante y el plan "Negocio ($55/mes)";
  - "Enviar otra" vuelve al formulario vacío;
  - con el servidor apagado aparece el aviso con el enlace a WhatsApp;
  - el campo trampa no se ve.

## Pendiente

- Hacer una solicitud real desde la web publicada y confirmar que llega a
  `ventas@corpsimtelec.com`. Revisar también la carpeta de spam.
- Si las solicitudes deben llegar a otra dirección, definir
  `CONTACTO_DESTINO` en Railway.
