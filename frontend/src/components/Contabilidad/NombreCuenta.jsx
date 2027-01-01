export default function NombreCuenta({ fila, arbol, children }) {
  const texto = <><span className="cuenta-codigo">{fila.codigo} </span>{fila.nombre}{children}</>;
  if (!fila.tieneHijos) return <span className="cuenta-indent cuenta-hoja">{texto}</span>;
  return (
    <button type="button" className="cuenta-indent cuenta-boton" aria-expanded={fila.abierta}
      onClick={() => arbol.alternar(fila.codigo)}>
      <span className="cuenta-flecha" aria-hidden="true">{fila.abierta ? '▾' : '▸'}</span>
      <span>{texto}</span>
    </button>
  );
}
