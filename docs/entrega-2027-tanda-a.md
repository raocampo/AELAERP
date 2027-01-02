# Arranque y diagnóstico del navegador

Entrega local de enero de 2027, sin despliegue ni migraciones en producción.

La API incorpora Helmet. La política CSP de la API y la web empieza en modo
solo informe. HSTS y SAMEORIGIN protegen la web; los logos públicos mantienen
acceso entre orígenes y las ventanas de pago conservan su apertura. Debe
verificarse el encabezado servido por Vercel después de una futura publicación.

`npm start` detiene el servidor si falla una migración. Los ajustes de esquema
devuelven sus fallos: se avisa por el monitor existente y, con
`ARRANQUE_ESTRICTO=on`, también detienen el arranque. La excepción explícita
`ARRANQUE_TOLERAR_ERRORES=on` permite continuar ante una migración fallida y
genera un aviso; requiere intervención del operador, no es el valor normal.
`start.sh` conserva sus etapas propias de Railway. El cifrado existente solo
ocurre al arrancar mediante los scripts que ya lo realizaban; esta entrega no
cambia claves, algoritmos ni cupos.

El navegador comunica únicamente clase de error, módulo y ubicaciones del
bundle. No transmite mensajes de excepciones, nombres de funciones, datos de
formularios, direcciones completas ni identidad de sesión. El servidor vuelve a
validar los campos. Hay límite por IP, tamaño y cantidad, agrupación y retención
acotada en memoria. El registro se pierde al reiniciar; la consola conserva una
línea técnica por evento nuevo según la retención del proveedor. No se envían
correos por errores del navegador.

Validación local: pruebas de sanitización y límite HTTP; caída forzada de
conexión en un proceso de arranque; lint y compilación web. Las comprobaciones
de navegador se registran en el informe privado de entrega, sin datos reales.

Referencias de configuración: [Helmet](https://github.com/helmetjs/helmet) y
[CSP en modo de informe](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy-Report-Only).
