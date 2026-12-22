# 2026-12-22 — Impresión térmica: app que se cerraba, recibo completo, hora y agente en Linux

Pruebas del usuario con una impresora térmica nueva de red y el agente de impresión en Fedora.

## Problemas encontrados

| Problema | Causa | Arreglo |
|---|---|---|
| App: al cobrar, la factura se emitía pero la app se cerraba y no imprimía | El servidor envía los totales Decimal como texto (`"157.00"`); la pantalla de éxito del cobro hacía `.toFixed(2)` sobre el texto → error de JS → el APK se cierra | `Number(...)` en checkout; la app 1.2.1 imprime sola el recibo al cobrar si hay impresora térmica (terminal, red o agente), sin abrir el PDF |
| Prueba de impresión con 10:05 p. m. a las 17:05 | El servidor (Railway) está en UTC y usaba `toLocaleString('es-EC')` sin zona | Hora de Ecuador (`America/Guayaquil`), 24 horas |
| «impresi├│n», «ELECTR├ÓNICA», «┬íGracias» | Se enviaba UTF-8; la impresora usa la página PC437 | `ESC t 0` + cada letra con su byte PC437 (á é í ó ú ñ Ñ ¡ ¿ son iguales en PC850); Á Í Ó Ú sin tilde |
| Ticket: «Fecha : Tue Dec 22», «Forma pago: 01», descripciones cortadas, «Documento autorizado por el SRI» con la factura pendiente | Formato viejo del ticket | Fecha dd/mm/aaaa + hora, nombre de la forma de pago con su valor, descripción completa en renglones, subtotales por tarifa, ambiente PRUEBAS, clave de acceso, enlace de descarga, dirección del establecimiento (sucursal); «Autorizada por el SRI» solo si lo está |
| Web: se imprimían dos recibos (PDF del navegador + ticket térmico) | La impresión automática abría el PDF y además se pulsaba el ticket | Con impresora térmica configurada el recibo del cobro es solo el ticket; «📄 Recibo en PDF» queda como opción |
| PDF del recibo cortado a la izquierda | Página de 204 pt (72 mm): el navegador la pegaba al borde | Página de 80 mm (227 pt) con 12 pt por lado (factura y nota de venta) |
| App: facturas del día con fecha 21/12 | La fecha de emisión (día a medianoche UTC) se mostraba en hora de Ecuador | `utils/fechas.ts`: `fechaCorta` (partes UTC) y `hoyLocal` (la fecha que se envía; antes en UTC salía «mañana» desde las 19:00) |
| Linux (Fedora): el comando de arranque automático se quedó instalando «cronie» | Fedora no trae `crontab` | Servicio de usuario de systemd (`~/.config/systemd/user/aela-agente.service`, reinicio automático, `loginctl enable-linger`) |

## Archivos

- `backend/utils/impresoraEscPos.js` — `codificarTexto`, `partirTexto`, `fechaTicket`, `fechaHoraEcuador`, formas de pago del SRI; `generarRecibo` nuevo; prueba y cocina con hora de Ecuador.
- `backend/routes/impresora.js` — `cargarRecibo()` compartido por la ruta de red/agente y `…/generar` (dirección de la sucursal, teléfono, ambiente, enlace público).
- `backend/utils/sri.js`, `backend/routes/notasVenta.js` — PDF del recibo a 80 mm.
- `backend/test/reciboTermico.test.js` — 7 pruebas.
- `frontend/src/components/POS/PuntoVenta.jsx` — `hayTermica`.
- `frontend/src/components/Sistema/AgenteImpresion.jsx` — Linux con systemd.
- `mobile/hooks/usePrint.ts` (`soloTermica`), `mobile/app/(tabs)/pos/checkout.tsx`, `facturas/nueva.tsx`, `facturas/index.tsx`, `mobile/utils/fechas.ts`, `app.json` 1.2.1.

## Para el usuario (Fedora)

1. Si el comando de crontab sigue detenido: Ctrl+C. Revise `crontab -l`; si aparece la línea `@reboot … aela-agente-impresion.cjs`, quítela con `crontab -e` (si es la única línea: `crontab -r`) para que no arranquen dos agentes.
2. Cierre el agente de la terminal (Ctrl+C) y copie el comando nuevo de Configuración → Impresión → Agente de impresión → Linux.
3. Comprobar: `systemctl --user status aela-agente` (debe decir *active (running)*). Registro: `journalctl --user -u aela-agente -f`.

## Pendientes

- Probar en la impresora real: tildes, ancho (42 caracteres en 80 mm) y corte.
- Instalar el APK 1.2.1 y cobrar una factura: debe mostrar «¡Documento emitido!» e imprimir solo.
