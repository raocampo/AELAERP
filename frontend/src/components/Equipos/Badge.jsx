// Etiqueta de color para estados (equipos y órdenes de servicio).
export default function Badge({ mapa, valor }) {
  const d = mapa[valor] || { label: valor, color: 'gris' };
  return <span className={`eqp-badge ${d.color}`}>{d.label}</span>;
}
