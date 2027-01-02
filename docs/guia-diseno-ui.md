# Guía de diseño de la interfaz (web)

**Obligatoria para cualquier persona o agente que toque `frontend/`.**
Estos criterios los fijó el propietario del producto (2027-01-01). No se cambian
sin su aprobación. Si una pantalla necesita algo distinto, se consulta primero.

## 1. Principio

Una sola línea de diseño en todos los módulos. Antes de crear un estilo nuevo,
usar el que ya existe. En el celular se evita el desplazamiento innecesario:
ni horizontal, ni listas larguísimas de tarjetas para mostrar pocos datos.

## 2. Botones

| Tipo | Apariencia | Uso |
|---|---|---|
| Principal | Morado `#7c3aed`, texto blanco | La acción de la pantalla: Guardar, Generar, Nueva…, Actualizar |
| Secundario | Blanco con borde gris | Exportar, Imprimir, Cancelar, Volver |
| Peligro | Rojo | Eliminar o anular |

- No hay botones principales verdes ni azul oscuro.
- Usar `btn-primary`, `btn-secondary` y `btn-danger`. No inventar clases por módulo.
- Las clases antiguas por módulo se igualan en `frontend/src/styles/unificado.css`.
- El verde y el rojo se reservan para **estados** (autorizado, anulado, saldos).

## 3. Encabezado de pantalla

Tarjeta blanca con título, descripción corta y acciones. En celular el título
mide 1.3rem y las acciones ocupan el ancho. Usar la clase `pagina-cabecera`
(o sumar la clase del módulo a la lista de `styles/movil.css`).

## 4. Menú entre secciones

- Computadora: pestañas subrayadas (texto morado y línea inferior en la activa), nunca botones rellenos ni tarjetas. El estilo está en `styles/unificado.css`; no darle color propio en el módulo.
- Celular: **lista desplegable**, como los filtros de Control de Cheques.
- Envolver la barra de pestañas con `<MenuSecciones>`
  (`components/Layout/MenuSecciones.jsx`). No usar pestañas que se deslizan.
- Excepción: elegir entre 2 vistas de lo mismo (Resumen / Formulario) puede
  quedar como dos botones juntos. Los meses de Estadísticas van como botones.

## 5. Tablas en celular

`utils/tarjetasMovil.js` decide la forma; no hace falta hacer nada al crear una tabla.

| Caso | Forma |
|---|---|
| Lista con botones de acción, o 6 columnas o más | Tarjetas con «Ver más» |
| Resumen corto (hasta 5 columnas, o con totales y sin botones) | Tabla compacta |
| Tabla donde se escribe (detalle de compra) | Una ficha por línea, campos en dos columnas |

- Listas muy largas y simples (catálogo de productos): una fila compacta por
  registro, no tarjetas.
- Texto largo con datos cortos: clase `filas-compactas` y `data-sin-tarjetas`.
- Cabecera de tabla clara (`#f8fafc`, texto gris) en cualquier tamaño.

## 6. Filtros y campos

- Celular: dos columnas parejas; listas, buscador y botón principal a lo ancho.
- Usar una de las clases de filtros de `styles/movil.css` (o `pagina-filtros`).
- Alto mínimo de campos y botones: 40 px.

## 7. Menú lateral

Talento Humano va **antes** de Configuración. El orden está en `GRUPOS_MENU`
(`components/Layout/Layout.jsx`).

## 8. Patrones para celular

- **Accesos rápidos:** lista desplegable «Ir a…», no botones que se deslizan.
- **Botones del encabezado:** dos por fila; la acción principal, al final y a todo el ancho.
- **Líneas que se escriben** (factura, compra, proforma): una ficha por línea, cada campo con su etiqueta.
- **Cuentas contables** (plan y estados financieros): árbol desplegable, se toca la cuenta para ver sus subcuentas, con botón «Desplegar todo». Usar `useArbolCuentas` y `NombreCuenta`.
- **Resultados destacados** (impuesto a pagar o crédito): título, cifra grande y detalle en líneas separadas.
- **Tema claro fijo:** no agregar `prefers-color-scheme: dark`.
- En un `useEffect`, no guardar un objeto nuevo si no cambió nada (devolver el anterior): provoca un bucle y la pantalla se cae.
- Probar con datos cargados **y** con la empresa vacía (sin plan de cuentas, sin productos).

## 9. Antes de entregar

1. Revisar a **375 px** y en computadora.
2. Con datos, incluidos nombres largos: nada se sale ni se corta.
3. `npm run lint`, `npm test`, `npm run build`.
4. Si cambia un criterio aprobado, actualizar esta guía en el mismo cambio.
