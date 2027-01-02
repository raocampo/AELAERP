import { useEffect, useState } from 'react';
import api from '../../services/api';
import './TableroCartera.css';

const dinero = (n) => `$${Number(n || 0).toFixed(2)}`;

function Tramo({ etiqueta, valor, maximo, tono }) {
  return (
    <div className="cartera-tramo">
      <span>{etiqueta}</span>
      <div><i className={tono} style={{ width: `${maximo > 0 ? (valor / maximo) * 100 : 0}%` }} /></div>
      <strong>{dinero(valor)}</strong>
    </div>
  );
}

export default function TableroCartera() {
  const [datos, setDatos] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vigente = true;
    api.get('/cxc/reporte/tablero')
      .then(({ data }) => { if (vigente) setDatos(data.data); })
      .catch((e) => { if (vigente) setError(e.response?.data?.mensaje || 'No se pudo cargar el tablero de cartera.'); });
    return () => { vigente = false; };
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!datos) return <p>Cargando cartera…</p>;

  const { vencido, porVencer } = datos.tramos;
  const maximo = Math.max(datos.sinPlazo, ...Object.values(vencido), ...Object.values(porVencer));

  return (
    <div className="cartera">
      <div className="cartera-cifras">
        <span>Total por cobrar<strong>{dinero(datos.total)}</strong></span>
        <span>Vencido<strong className="mal">{dinero(datos.vencido)}</strong></span>
        <span>Por vencer<strong>{dinero(datos.porVencer)}</strong></span>
        <span>Cobrado este mes<strong className="ok">{dinero(datos.cobradoMes)}</strong></span>
      </div>

      <section>
        <h2>Cómo está la cartera</h2>
        <Tramo etiqueta="Vencido 1 a 30 días" valor={vencido.d1_30} maximo={maximo} tono="t1" />
        <Tramo etiqueta="Vencido 31 a 60 días" valor={vencido.d31_60} maximo={maximo} tono="t2" />
        <Tramo etiqueta="Vencido 61 a 90 días" valor={vencido.d61_90} maximo={maximo} tono="t3" />
        <Tramo etiqueta="Vencido más de 90 días" valor={vencido.d91_mas} maximo={maximo} tono="t3" />
        <Tramo etiqueta="Vence en 7 días" valor={porVencer.semana} maximo={maximo} tono="t0" />
        <Tramo etiqueta="Vence después" valor={porVencer.despues} maximo={maximo} tono="t0" />
        <Tramo etiqueta="Sin plazo registrado" valor={datos.sinPlazo} maximo={maximo} tono="gris" />
      </section>

      <section>
        <h2>Quién debe más</h2>
        {datos.clientes.length === 0 && <p>No hay cuentas por cobrar.</p>}
        {datos.clientes.map((c) => (
          <div key={c.identificacion || c.cliente} className="cartera-cliente">
            <span>{c.cliente}<small>{c.identificacion} · {c.facturas} factura(s)</small></span>
            <span className="cartera-saldo"><strong>{dinero(c.total)}</strong>{c.vencido > 0 && <small className="mal">vencido {dinero(c.vencido)}</small>}</span>
          </div>
        ))}
      </section>
      <p className="cartera-nota">Considera facturas autorizadas. Las notas de venta a crédito no aparecen aquí.</p>
    </div>
  );
}
