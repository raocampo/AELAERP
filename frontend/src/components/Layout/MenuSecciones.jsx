import { useLayoutEffect, useRef, useState } from 'react';

// Menú entre secciones de una pantalla. En computadora se ven las pestañas; en
// el celular, una lista desplegable. Envuelve la barra de pestañas tal como
// está: las opciones salen de sus botones, así no se repiten los nombres.
// Regla de diseño: docs/guia-diseno-ui.md
const ACTIVO = /(^|\s)(active|activo|activa)(\s|$)/;
const ACCION = /btn-primary|btn-secondary|subtab-action/;

const botonesDe = (caja) => [...(caja?.firstElementChild?.children || [])]
  .filter((b) => b.tagName === 'BUTTON' && !ACCION.test(b.className));

// «Fondos activos» y su contador van en nodos separados: se unen con un espacio.
const textoDe = (boton) => [...boton.childNodes].map((n) => n.textContent.trim()).filter(Boolean).join(' ');

export default function MenuSecciones({ children, etiqueta = 'Sección' }) {
  const caja = useRef(null);
  const [menu, setMenu] = useState({ opciones: [], activa: 0 });
  const firma = useRef('');

  // Sin dependencias a propósito: las opciones cambian con la pantalla. Solo se
  // toca el estado cuando cambia la firma: llamar a setMenu en cada redibujado
  // (aunque devuelva lo mismo) provoca un bucle en pantallas grandes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const botones = botonesDe(caja.current);
    botones.forEach((b) => b.setAttribute('data-seccion', ''));
    const opciones = botones.map(textoDe);
    const activa = Math.max(0, botones.findIndex((b) => ACTIVO.test(b.className) || b.getAttribute('aria-selected') === 'true'));
    const nueva = `${activa}|${opciones.join('|')}`;
    if (nueva !== firma.current) {
      firma.current = nueva;
      setMenu({ opciones, activa });
    }
  });

  return (
    <div className="menu-secciones" ref={caja}>
      {children}
      {menu.opciones.length > 1 && (
        <select className="menu-secciones-lista" aria-label={etiqueta} value={menu.activa}
          onChange={(e) => botonesDe(caja.current)[Number(e.target.value)]?.click()}>
          {menu.opciones.map((texto, i) => <option key={texto} value={i}>{texto}</option>)}
        </select>
      )}
    </div>
  );
}
