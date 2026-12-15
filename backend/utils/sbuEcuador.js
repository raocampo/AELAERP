// ====================================
// SALARIO BÁSICO UNIFICADO (SBU) — Ecuador
// backend/utils/sbuEcuador.js
//
// Valor oficial por año (acuerdos del Ministerio del Trabajo). La nómina usa
// el SBU del año del período que se calcula, no el de hoy, para que recalcular
// un mes de un año anterior dé el mismo décimo cuarto e impuesto a la renta.
// El campo configuracion_sistema.sbuEcuador solo se usa para años que aún no
// están en esta tabla (p. ej. el SBU del año siguiente decretado en
// diciembre, antes de actualizar AELA).
//
// Actualizar cada diciembre con el acuerdo ministerial del año siguiente.
// ====================================

const SBU_POR_ANIO = {
  2023: 450, // Decreto Ejecutivo 611
  2024: 460, // Acuerdo MDT-2023-175
  2025: 470, // Acuerdo MDT-2024-246
  2026: 482, // Acuerdo MDT-2025-195 (R.O. Supl. 187, 18-dic-2025)
  2027: 500, // Decreto Ejecutivo 538 (23-nov-2026); acuerdo ministerial de formalización pendiente
};

const ANIOS = Object.keys(SBU_POR_ANIO).map(Number).sort((a, b) => a - b);
const SBU_ULTIMO = SBU_POR_ANIO[ANIOS[ANIOS.length - 1]];

/**
 * SBU vigente para `anio`. Años de la tabla → valor oficial; años
 * posteriores → el valor configurado por la empresa (si lo hay) o el último
 * conocido; años anteriores a la tabla → el primero conocido.
 */
function sbuVigente(anio, valorConfigurado = null) {
  const a = Number(anio);
  if (SBU_POR_ANIO[a]) return SBU_POR_ANIO[a];
  if (a > ANIOS[ANIOS.length - 1]) {
    const configurado = Number(valorConfigurado);
    return configurado > 0 ? configurado : SBU_ULTIMO;
  }
  return SBU_POR_ANIO[ANIOS[0]];
}

module.exports = { SBU_POR_ANIO, SBU_ULTIMO, sbuVigente };
