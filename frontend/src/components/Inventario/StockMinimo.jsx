import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import api from '../../services/api';
import { descargarExcel } from '../../utils/exportCsv';
import { useAuth } from '../../context/useAuth';
import '../Facturacion/FacturasSinCorreo.css';
export default function StockMinimo() {
  const { sistema } = useAuth();
  const habilitado = sistema?.planBasico === false;
  const [datos, setDatos] = useState(null);
  useEffect(() => {
    if (!habilitado) return;
    let vigente = true;
    api.get('/operacion/stock-minimo').then(({ data }) => { if (vigente) setDatos(data.data); }).catch(() => toast.error('No se pudo consultar el stock mínimo.'));
    return () => { vigente = false; };
  }, [habilitado]);
  if (!habilitado) return <p>Esta función requiere un plan con operación avanzada.</p>;
  return <section className="sin-correo">
    <div className="pagina-cabecera"><h1>Stock mínimo</h1><p>Existencias totales de la empresa. Los valores negativos incluyen movimientos pendientes de regularización.</p></div>
    <button className="btn-secondary" onClick={() => descargarExcel(api, '/operacion/stock-minimo', { formato: 'xlsx' }, 'stock-minimo.xlsx').catch(() => toast.error('No se pudo descargar el reporte.'))}>Descargar Excel completo</button>
    {!datos ? <p>Cargando…</p> : <>
      <p>{datos.total} productos · {datos.negativos} con existencias negativas</p>
      {[true, false].map(negativo => <section key={String(negativo)}><h2>{negativo ? 'Existencias negativas' : 'En el mínimo o por debajo'}</h2><div className="sin-correo-lista">
        {datos.filas.filter(p => p.negativo === negativo).map(p => <article key={p.id}><strong>{p.codigo} · {p.nombre}</strong><span>Existencias: {p.stock} · Mínimo: {p.minimo}</span></article>)}
      </div></section>)}
    </>}
  </section>;
}
