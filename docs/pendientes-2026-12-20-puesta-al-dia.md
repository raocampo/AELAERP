# Puesta al día de la copia local — 2026-12-20

No hubo desarrollo en esta sesión: solo se sincronizó la copia local con `main` y se revisaron los pendientes.

## Realizado

- La copia local estaba **74 commits atrás** (de `71ef8e7`, 2026-10-13, a `2bebf51`, 2026-12-19).
  - Los archivos «modificados» eran restos de la sincronización de MEGA.
  - Frente a `origin/main` solo había líneas de menos y ningún contenido propio, así que se aplicó `git reset --hard origin/main`.
- Rutina posterior: `npx prisma generate` y `node -r dotenv/config scripts/applySchemaFixes.js`.
  - Resultado: 305 sentencias verificadas en BD_master.
  - Las advertencias se deben a que la BD maestra local no tiene tablas de tenant.
  - No hay tenants activos en local.
- Pruebas del backend: **417/417**, igual que en el cierre del 19.

## Pendientes vigentes (resumen; el detalle está en los documentos de origen)

### Con fecha

1. **Tabla de impuesto a la renta 2027**: el SRI aún no la publica al 20 de diciembre (la de 2026 salió el 29-dic-2025). Hay que agregarla a `TABLAS_LORTI` (`backend/utils/tablaRentaPN.js`) antes de la nómina de enero.
2. **Canasta familiar básica 2027** (`CFB_2026` en `rebajaGastosPersonales.js`): se publica en enero o febrero.

### Sin confirmar por el usuario

3. **ATS de Laboratorio San José**: el arreglo del detalle de ventas del 10 de noviembre (`b7a56e2`, `9ca09a9`) sigue sin validarse en DIMM con el ATS 2026-10 regenerado (`pendientes-2026-11-10-ats-detalle-ventas.md`). No hay ninguna confirmación escrita de DIMM desde octubre.
4. **Pruebas en producción** del cierre del 19, que hace el usuario:
   - Equipos y Servicio Técnico: orden, etiqueta, WhatsApp y QR;
   - importar ventas del SRI;
   - paginación de facturas;
   - APK nuevo;
   - Agente de impresión.
5. Pendientes anteriores:
   - etiquetas en la impresora térmica;
   - venta sin internet;
   - conciliar con XML la compra del 10 de diciembre;
   - primera baja de inventario real;
   - fichas de Activos Fijos;
   - Buzón SRI con Chromium en Railway.

### Con el contador

6. Trade-in:
   - forma de pago 15;
   - liquidación con IVA 0 %;
   - cuenta puente 2.1.05.001.
7. Tramos del art. 39.2.1 (pago a cuenta de utilidades) y cuentas de gasto para las bajas de inventario.

### Desarrollo sugerido (nada autorizado)

8. Equipos:
   - tiempos por técnico;
   - anticipo al recibir el equipo;
   - patrón de desbloqueo dibujado;
   - margen por unidad con el descuento general prorrateado.
9. Sucursales, fases 2 a 4.
10. Modo sin conexión en Compras y Caja Diaria.
11. Seguridad: verificación en dos pasos y auditoría ampliada.
12. App en terminales Sunmi, Zebra y PAX.
13. Agente de impresión como `.exe`.
14. Limpieza a fondo de `estado-proyecto.md`.

### Dependen de terceros

15. AVALAB: facturas faltantes, notas de crédito y cobros.
