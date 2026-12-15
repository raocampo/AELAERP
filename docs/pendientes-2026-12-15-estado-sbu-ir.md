# Estado del proyecto, SBU 2027 y tabla de IR por año — 2026-12-15

## Realizado

1. **Copia local al día con `main`**. Se trajeron los cambios de Compras
   del 10 de diciembre (`608be01`, `fd28c91`, `91b13f9`): precisión de
   cuatro decimales y "Conciliar con XML".
2. **`estado-proyecto.md` actualizado**:
   - fecha de referencia y resumen con los módulos de diciembre;
   - la sección "Pendiente" se reescribió como lista vigente.
   La lista anterior acumulaba bloques por sesión desde julio y tenía
   puntos ya resueltos: salida a producción, SuperAdmin, PayPhone, correo
   de bienvenida, cifrado de credenciales, IR en nómina y SBU por año.
   También se corrigieron los riesgos que ya no aplican (SBU fijo en
   $460, IR "no implementado").
3. **SBU 2027 = USD 500**:
   - Fuente: Decreto Ejecutivo 538, firmado el 23-nov-2026 y vigente desde
     el 1-ene-2027.
   - Falta el número del acuerdo ministerial de formalización, solo como
     referencia: el valor no cambia.
   - Se cargó en `backend/utils/sbuEcuador.js` y se actualizaron las
     pruebas, el texto de Configuración del Sistema y el valor por defecto.
   - Las nóminas de 2026 siguen con USD 482: cada año usa su propio valor.
4. **Tabla de impuesto a la renta por año**:
   - **Antes**: `tablaRentaPN.js` tenía una sola tabla, la de 2026. En enero
     se habría calculado la nómina de 2027 con ella sin ningún aviso. Además,
     al reemplazarla por la de 2027, el anticipo del F101 del ejercicio 2026
     habría usado la tabla equivocada.
   - **Ahora**: `TABLAS_LORTI` guarda una tabla por año y
     `tablaRentaPorAnio(anio)` elige la correcta. La nómina, la recalculación
     y la calculadora de IR pasan el año del período, y el anticipo del F101
     pasa el año del ejercicio.
   - La calculadora informa `tablaAnio` y `tablaOficial`. Si es `false`,
     todavía no está la tabla del año pedido.
   - La tabla 2027 **aún no la publica el SRI**: normalmente sale a fines de
     diciembre (la de 2026 se publicó el 29-dic-2025). Cuando salga, basta con
     agregarla a `TABLAS_LORTI`.

## Verificación

- Backend: 294/294 pruebas, incluidas las nuevas de SBU 2027 y de la tabla
  de IR por año.
- Frontend: lint sin advertencias, 31/31 pruebas y build correcto.

## Pendiente inmediato

- Cargar la **tabla de IR 2027** apenas el SRI publique la resolución,
  antes de procesar la nómina de enero.
- Actualizar la **canasta familiar básica 2027** (`CFB_2026` en
  `rebajaGastosPersonales.js`) cuando salga el boletín del SRI, en enero o
  febrero.
- La lista completa y vigente está en `estado-proyecto.md`, sección
  "Pendiente".
