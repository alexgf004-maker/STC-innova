// Áreas que no se muestran en la oficina (campañas temporales terminadas). No
// se borra nada: sus datos, reglas y vistas siguen en la app; solo dejan de
// aparecer en Inicio, Áreas, el menú de PC, Usuarios y Bodega. Para ocultar una
// se agrega aquí (AMI, por ejemplo, va y viene) y para mostrarla se quita.
export const AREAS_OCULTAS = [];
export const areaVisible = a => !AREAS_OCULTAS.includes(a);
