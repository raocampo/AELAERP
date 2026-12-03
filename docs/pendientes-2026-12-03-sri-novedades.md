# Revisión de novedades del SRI — 2026-12-03

## Alcance

Revisión de normativa del SRI vigente a diciembre de 2026 contra AELA, con
fuentes oficiales donde fue posible: Ficha Técnica de comprobantes
electrónicos offline **v2.34** (27-jul-2026, leída del PDF oficial, control
de cambios y anexos 22 a 26), LRTI codificada del SRI (Art. 39.2.1) y listado
de resoluciones 2026.

## Ya cumplido (sin cambios)

| Norma | Estado |
| --- | --- |
| Anexo 26 / Res. NAC-DGERCGC26-00000027: `campoAdicional nombre="RUC Proveedor"` | Cumple en los 6 comprobantes y en el RIDE; el nombre coincide exacto con la ficha |
| Anexo 25 / Res. 26-00000024 y 28: transporte comercial (`<placa>`, códigos H492001/H492002) | Implementado |
| Anexo 22: leyendas RIMPE | Implementado |
| Res. 26-00000009: porcentajes de retención de renta desde mar-2026 | Implementado (tabla con vigencia por fecha) |
| Res. 25-00000014/17: anulación, consumidor final, transmisión inmediata | Implementado (jul-2026) |
| Verificación de régimen RIMPE/General contra el catastro | Implementado (nov-2026) |

## Implementado

1. **Anexo 24 — Grandes contribuyentes** (ficha v2.28): faltaba. Nuevo campo
   `configuracion_sri.granContribuyente` (número de resolución de
   designación). Si tiene valor, factura, nota de crédito, nota de débito y
   liquidación de compra llevan
   `<campoAdicional nombre="Gran Contribuyente">NAC-…</campoAdicional>` (formato
   del ejemplo oficial de la ficha) y la leyenda en el RIDE. Retención y guía
   no lo llevan. Campo en Configuración SRI, con validación de formato.
2. **Anexo 23 — Materiales de construcción** (Res. NAC-DGERCGC24-00000013): el
   código auxiliar del producto nunca llegaba al XML. Ahora, si el producto
   tiene como código auxiliar uno de los 18 códigos de la Tabla 31
   (F010101…F010804), la factura lo escribe en `<codigoAuxiliar>`. Los demás
   códigos auxiliares (códigos de barras) siguen sin ir al XML. El formulario
   de productos sugiere el catálogo y muestra la subcategoría. El código de
   transporte tiene prioridad.
3. **Pago a cuenta sobre utilidades no distribuidas** (Art. 39.2.1 LRTI, R.O.
   Supl. 112 de 28-ago-2025; Res. NAC-DGERCGC26-00000026): nueva pestaña en
   Declaraciones. Sugiere el saldo al 31 de julio desde las cuentas de
   resultados (plan base 3.1.03.001/002; Supercias 30601/30602/30701/30702),
   permite restar dividendos, capitalizaciones y montos restringidos, y aplica
   una única tarifa sobre el 100% de la base (texto oficial). Muestra pago
   único (código 1077) o tres cuotas (1078). Solo sociedades (tercer dígito
   del RUC 9 o 6).
4. **Declaración y pago conjunto** (Res. NAC-DGERCGC25-00000030, vigente desde
   3-nov-2025, reformada por 26-00000016): aviso en F103; declarar sin pagar
   equivale a no presentar.

## Validación

- Backend 259/259 (15 nuevas: gran contribuyente en XML de factura/NC/ND y
  no en retención, catálogo y escritura de `codigoAuxiliar`, prioridad de
  transporte, cálculo del pago a cuenta y saldo sugerido).
- RIDE de factura, NC y ND generados con la leyenda y verificados por texto.
- Frontend: lint sin errores, 31/31, build.

## Pendiente / a confirmar

- Los tramos de la tabla del Art. 39.2.1 vienen de guías tributarias que
  coinciden entre sí; la LRTI codificada remite a la pág. 50 del R.O. Supl.
  112. Confirmar con el contador antes de declarar (la pantalla lo advierte).
- Circular NAC-DGECCGC26-00000006 (sep-2026, justificación de bajas de
  inventario como gasto deducible): revisar si conviene un registro de bajas
  con su documentación en Inventario.
- Res. 26-00000036/37 (clave de usuario, RUC) no afectan al sistema.
