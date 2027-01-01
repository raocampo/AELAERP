function normalizarUmbral(valor) {
  if (valor === null || valor === '') return null;
  const n = typeof valor === 'number' ? valor : (typeof valor === 'string' && /^\d+(?:\.\d{1,2})?$/.test(valor) ? Number(valor) : NaN);
  if (!Number.isFinite(n) || n <= 0 || n > 999999999999.99 || Math.abs(n * 100 - Math.round(n * 100)) > 0.001) throw new Error('El umbral debe ser positivo y tener como máximo dos decimales, o quedar sin configurar.');
  return Math.round(n * 100) / 100;
}
function avisoBancarizacion(umbral, monto) {
  if (typeof monto !== 'number' && !(typeof monto === 'string' && /^\d+(?:\.\d{1,2})?$/.test(monto))) throw new Error('Monto no válido.');
  const valor = Number(monto);
  if (!Number.isFinite(valor) || valor < 0) throw new Error('Monto no válido.');
  if (umbral == null) return { configurado: false, umbral: null, superaUmbral: false, advertencia: null };
  const limite = normalizarUmbral(umbral);
  const superaUmbral = Math.round(valor * 100) >= Math.round(limite * 100);
  return { configurado: true, umbral: limite, superaUmbral, advertencia: superaUmbral ? 'Revise la bancarización y el medio de pago con su contador según el umbral configurado por su empresa.' : null };
}
module.exports = { normalizarUmbral, avisoBancarizacion };
