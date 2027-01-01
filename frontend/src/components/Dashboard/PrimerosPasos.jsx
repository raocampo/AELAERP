import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
export default function PrimerosPasos() {
  const [pasos, setPasos] = useState([]);
  useEffect(() => {
    let vigente = true;
    api.get('/operacion/primeros-pasos').then(({ data }) => { if (vigente) setPasos(data.data || []); }).catch(() => {});
    return () => { vigente = false; };
  }, []);
  if (!pasos.length) return null;
  return <details className="dash-card" style={{ marginBottom: 16 }}><summary>Primeros pasos · {pasos.length} pendientes</summary><ul>{pasos.map(p => <li key={p.codigo} style={{ marginTop: 10 }}><Link to={p.enlace}>{p.texto}</Link></li>)}</ul></details>;
}
