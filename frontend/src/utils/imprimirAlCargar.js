/**
 * Lanza la impresión de una ventana o iframe ya escrito. Se hace desde quien la
 * abre, no con un <script> dentro del documento: la política de contenido (CSP)
 * no permite código en línea.
 */
export function imprimirAlCargar(ventana, retraso = 0) {
  const lanzar = () => setTimeout(() => { ventana.focus(); ventana.print(); }, retraso);
  if (ventana.document.readyState === 'complete') lanzar();
  else ventana.addEventListener('load', lanzar, { once: true });
}
