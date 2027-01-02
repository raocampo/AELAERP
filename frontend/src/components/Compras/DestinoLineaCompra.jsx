export default function DestinoLineaCompra({ linea, onChange, disabled = false }) {
  return <fieldset disabled={disabled} style={{ minWidth: 0 }}><legend>Destino de la compra</legend>
    <select aria-label="Destino de la línea" value={linea.destinoCompra || ''} onChange={e => onChange({ ...linea, destinoCompra: e.target.value, destinoConfirmado: false })}><option value="">Revise la sugerencia</option><option value="INVENTARIO">Inventario</option><option value="GASTO">Gasto</option><option value="ACTIVO_FIJO">Activo fijo</option></select>
    <label><input type="checkbox" checked={linea.destinoConfirmado === true} onChange={e => onChange({ ...linea, destinoConfirmado: e.target.checked })} />Confirmo el destino</label>
    <label>Deducibilidad confirmada por el contador <select aria-label="Deducibilidad de la línea" value={typeof linea.noDeducible === 'boolean' ? (linea.noDeducible ? 'NO_DEDUCIBLE' : 'DEDUCIBLE') : ''} onChange={e => onChange({ ...linea, noDeducible: e.target.value === '' ? undefined : e.target.value === 'NO_DEDUCIBLE' })}><option value="">Por confirmar</option><option value="DEDUCIBLE">Deducible</option><option value="NO_DEDUCIBLE">No deducible</option></select></label>
  </fieldset>;
}
