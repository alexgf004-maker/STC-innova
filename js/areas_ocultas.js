// Áreas que ya no se muestran en la oficina (campañas temporales que
// terminaron). No se borra nada: sus datos, reglas y vistas siguen en la
// app; solo dejan de aparecer en Inicio, Áreas, Usuarios y Bodega. Para
// volver a mostrar una, se quita de esta lista.
export const AREAS_OCULTAS = ['AMI'];
export const areaVisible = a => !AREAS_OCULTAS.includes(a);
