// Precios de los planes (USD). Único lugar del servidor: el monto de un pago se
// calcula aquí, nunca se toma del navegador.
const PRECIOS = {
  lite:   { mensual: 0,  anual: 0   },
  medium: { mensual: 29, anual: 290 },
  pro:    { mensual: 59, anual: 590 },
};

function precioDe(plan, periodo) {
  return Object.hasOwn(PRECIOS, plan) && Object.hasOwn(PRECIOS[plan], periodo) ? PRECIOS[plan][periodo] : 0;
}

module.exports = { PRECIOS, precioDe };
