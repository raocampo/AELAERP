export function avisoIdentificacion(tipo, identificacion) {
  const id = String(identificacion || '').trim();
  if (!['04', '05'].includes(tipo)) return null;
  const longitud = tipo === '04' ? 13 : 10;
  if (!new RegExp(`^\\d{${longitud}}$`).test(id)) return 'Revise la longitud y el formato de la identificación; confirme con el proveedor.';
  // El control de cédula no debe rechazar RUC de otros tipos de contribuyente.
  if (Number(id[2]) >= 6) return 'Confirme esta identificación con la información oficial del proveedor; no se ha validado su dígito.';
  const suma = id.slice(0, 9).split('').reduce((s, c, i) => { const n = Number(c) * (i % 2 ? 1 : 2); return s + (n > 9 ? n - 9 : n); }, 0);
  return (10 - suma % 10) % 10 === Number(id[9]) ? null : 'El dígito no coincide con el control local. Puede guardar si confirmó la identificación con el proveedor.';
}
