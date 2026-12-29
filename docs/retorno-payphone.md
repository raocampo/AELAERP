# Retorno de PayPhone

El retorno GET de `/api/suscripcion-pago/payphone-callback` registra el aviso y responde con una redirección 303 a `/suscripcion` en APP_BASE_URL. La pantalla indica que el pago está en revisión. Si no se registra el aviso, informa del problema y orienta a consultar las solicitudes o soporte. El destino se construye con la configuración del servidor; no se acepta una URL de regreso suministrada por el navegador.

El aviso POST del servidor conserva la respuesta JSON. Ninguno de los dos activa automáticamente un plan. La recepción de un aviso no equivale a verificar el pago.

La documentación oficial distingue la [notificación de API Sale](https://docs.payphone.app/api-sale) del [regreso del navegador del Botón de Pago](https://docs.payphone.app/boton-de-pago). La [notificación externa](https://docs.payphone.app/notificacion-externa) utiliza POST con JSON.

Se probó el registro y la redirección con PostgreSQL y se comprobó el mensaje de la pantalla con Chrome local y API simulada. No se hizo un pago real.

Antes de habilitar PayPhone en producción, validar con las credenciales y el producto contratados el contrato de inicio del checkout: el código existente llama a Sale y espera enlaces payWithCard/payWithPayPhone, que la documentación actual muestra para Button/Prepare. Ese iniciador y la confirmación del proveedor no se rediseñaron en esta revisión; requieren una comprobación controlada antes de dar por validado el circuito completo. Se conserva la aprobación manual del plan.
