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

- ~~Hacer una solicitud real desde la web publicada~~: hecho el 2026-12-17,
  llegó a `ventas@corpsimtelec.com` (Zoho Mail).
- Si las solicitudes deben llegar a otra dirección, definir
  `CONTACTO_DESTINO` en Railway.

## Acuse automático y respuesta sugerida (2026-12-17, segunda parte)

El usuario confirmó que la solicitud real llegó a Zoho y pidió una respuesta
automática o una plantilla para responder. Se hicieron las dos cosas.

### Acuse de recibo automático al visitante

- Se envía después de que el correo a ventas salió bien.
- Asunto: "Recibimos tu solicitud de demostración — AELA ERP".
- "Responder a" es ventas, así que si el visitante contesta, le llega a ventas.
- **Texto fijo.** Solo usa:
  - el primer nombre del visitante, únicamente con letras;
  - el plan, solo si es uno de los de la lista del formulario.
- No repite el mensaje ni la empresa. Así nadie puede usar el formulario para
  mandar contenido propio a correos ajenos.
- Promete contacto en máximo 1 día hábil y trae un botón de WhatsApp y el
  enlace a las herramientas del SRI.
- **Límite:** un acuse por dirección de correo cada 24 horas (en memoria).
- **Si el acuse falla:** se registra en el log y el visitante igual ve
  "Recibimos tu solicitud".
- **Para desactivarlo:** `CONTACTO_ACUSE=0` en Railway.

> Esto reemplaza la decisión anterior de no enviar nada al visitante. El riesgo
> de abuso queda acotado por el texto fijo, el límite por correo, el límite por
> IP y el campo trampa.

### Respuesta sugerida en el correo a ventas

- Al final del correo que llega a ventas hay un recuadro "Respuesta sugerida",
  personalizado con:
  - el primer nombre;
  - el plan;
  - lo que conviene mostrar en la demo según el plan. Por ejemplo, en Negocio:
    POS e inventario.
- El botón **"Responder con esta plantilla"** es un enlace `mailto:` que abre
  un correo nuevo con el destinatario, el asunto y el texto ya escritos.
  - Desde Zoho Mail en el navegador, el enlace se abre en el programa de correo
    predeterminado del equipo.
  - Si no abre Zoho, la alternativa es copiar el texto del recuadro y usar
    "Responder".

### Plantilla para guardar en Zoho Mail (opcional)

En Zoho Mail: Configuración → Plantillas → Nueva plantilla. Pegar este texto y
cambiar [Nombre] y [plan] al usarla:

```
Asunto: Tu demostración de AELA ERP

Hola [Nombre],

Gracias por tu interés en AELA ERP y en el Plan [plan].

Te propongo una demostración de 30 minutos por videollamada para mostrarte
cómo facturar electrónicamente y organizar tu negocio, con ejemplos de tu
propio negocio.

¿Qué día y hora te quedan mejor esta semana? También podemos coordinar por
WhatsApp.

Mientras tanto, puedes crear tu cuenta gratis y probar la facturación
electrónica: https://aelaerp.corpsimtelec.com/registro.html

Saludos,
Equipo AELA ERP
WhatsApp: +593 97 889 3520
https://aelaerp.corpsimtelec.com
```

### Pruebas

- **`contactoPublico.test.js`:** pasó de 7 a 12 pruebas, todas con el correo
  simulado. Las nuevas cubren:
  - el acuse no repite el mensaje ni la empresa y quita las etiquetas del
    nombre;
  - un plan que no está en la lista no se menciona;
  - un solo acuse cada 24 h por correo, y `CONTACTO_ACUSE=0` lo desactiva;
  - si el acuse falla, la solicitud igual responde OK;
  - la respuesta sugerida y el enlace `mailto:` vienen prellenados.
- **Suite completa del backend:** 338/338.
- **Revisión visual:** los dos correos se dibujaron con Chrome sin ventana y se
  revisaron.

### Pendiente

- Hacer otra solicitud real desde la web y confirmar:
  - que el acuse llega al correo del visitante, revisando también spam;
  - que el botón "Responder con esta plantilla" abre bien desde Zoho.
