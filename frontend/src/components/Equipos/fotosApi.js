// Subida y lectura de las fotos del taller (con la sesión del usuario).
import toast from 'react-hot-toast';
import api from '../../services/api';
import { reducirFoto } from './equiposUtils';

export async function subirFotos(ordenId, archivos, etapa = 'RECEPCION', descripcion = '') {
  let ok = 0;
  for (const original of archivos) {
    const archivo = await reducirFoto(original);
    const fd = new FormData();
    fd.append('foto', archivo);
    fd.append('etapa', etapa);
    if (descripcion) fd.append('descripcion', descripcion);
    try {
      await api.post(`/servicio-tecnico/ordenes/${ordenId}/fotos`, fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      ok++;
    } catch (e) {
      toast.error(e.response?.data?.mensaje || `No se pudo subir ${original.name}`);
    }
  }
  return ok;
}

// Imagen protegida (requiere sesión): se descarga con el token y se muestra
// como blob.
export async function urlFoto(id) {
  const r = await api.get(`/servicio-tecnico/fotos/${id}`, { responseType: 'blob' });
  return URL.createObjectURL(r.data);
}
