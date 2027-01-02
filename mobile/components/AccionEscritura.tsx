import React from 'react';
import { useAccesoSuscripcion } from '../services/accesoSuscripcion';

export default function AccionEscritura({ as: Elemento, children, ...props }: { as: React.ElementType; children?: React.ReactNode; [key: string]: any }) {
  const { modo } = useAccesoSuscripcion();
  const style = modo !== 'lectura' ? props.style : typeof props.style === 'function' ? (state: unknown) => [props.style(state), { opacity: 0.4 }] : [props.style, { opacity: 0.4 }];
  return <Elemento {...props} disabled={modo === 'lectura' || props.disabled} accessibilityState={{ ...props.accessibilityState, disabled: modo === 'lectura' || !!props.disabled }} style={style}>{children}</Elemento>;
}
