/**
 * js/views/cambios_especial.js
 * Oficina: subir el Excel de la ruta especial de Cambio de medidores (ver
 * js/especiales.js). Muestra qué entra, ubica cada medidor (padrones por NC o
 * medidor; si no, por dirección con Google) y crea las órdenes sin asignar.
 * Las que ya estaban (mismo NC en otra ruta especial) no se repiten.
 * También la descarga en su mismo formato (descargarEspecial).
 */
import { db } from '../firebase.js';
import { toast } from '../ui.js';
import { leerExcelEspecial, libroEspecial } from '../especiales.js';
import { cargarIndiceUbicaciones, ubicarPorCodigos } from '../ubicaciones.js';
import { geocodificar, leerClave } from '../geocodificar.js';
import { cargarXLSX, xlsxListo } from '../libs.js';
import { abrirCarga, elegirExcel, guardarLotes } from '../carga_previa.js';

/** alTerminar(): para recargar las órdenes después de subirlas. */
export function abrirImportEspecial({ session, alTerminar }) {
  elegirExcel((file, otro) => importar(file, otro, session, alTerminar));
}

async function importar(file, otro, session, alTerminar) {
  if (!await xlsxListo()) return;
  const v = abrirCarga({ etiqueta: 'Cambios', titulo: 'Subir ruta especial', archivo: file.name, otro });
  try {
    const r = leerExcelEspecial(window.XLSX.read(await file.arrayBuffer(), { type: 'array' }), window.XLSX);
    if (r.error) throw new Error(r.error);
    const col = db.collection('cambios_ordenes');
    const ya = new Set((await col.where('especial', '==', true).get()).docs.map(d => String(d.data().nc || '')));
    const nuevas = r.data.filter(o => !ya.has(o.nc)).map(o => ({ ...o, rutaEspecial: file.name }));
    const yaEstaban = r.data.length - nuevas.length;
    let hayClave = false;
    try { hayClave = !!(await leerClave()); } catch {}
    // Padrones: por contrato o medidor del cliente
    let padron = 0;
    if (nuevas.length) {
      try {
        const p = await cargarIndiceUbicaciones(idx => nuevas.some(o => !ubicarPorCodigos(idx, { nc: o.nc, medidor: o.serieActual })));
        nuevas.forEach(o => {
          const u = ubicarPorCodigos(p.indice, { nc: o.nc, medidor: o.serieActual });
          if (!u) return;
          Object.assign(o, { latitud: u.lat, longitud: u.lng });
          if (!u.exacta) Object.assign(o, { ubicacionAprox: true, ubicacionTipo: u.fuente });
          padron++;
        });
      } catch (err) { console.warn('[especial] padrón:', err.message); }
    }
    if (!v.abierta) return;
    const una = (k, a, b) => (k === 1 ? a : b);
    const porV = {};
    nuevas.forEach(o => { const k = o.voltaje ? o.voltaje + 'V' : 'sin voltaje'; porV[k] = (porV[k] || 0) + 1; });
    const sinPunto = nuevas.filter(o => !o.latitud).map(o => 'NC ' + o.nc);
    const refs = nuevas.map(() => col.doc());   // fijas: si hay que reintentar no se duplican
    let google = 0;
    v.mostrar({
      total: nuevas.length,
      unidad: una(nuevas.length, 'medidor nuevo', 'medidores nuevos'),
      sub: nuevas.length ? 'Entran sin asignar. No toca el resto del mapa' : 'Todos los del archivo ya estaban subidos',
      puntos: nuevas.filter(o => o.latitud).map(o => ({ lat: Number(o.latitud), lng: Number(o.longitud), color: '#e879f9' })),
      leyenda: [['#e879f9', 'Ruta especial']],
      filas: [
        ...Object.entries(porV).map(([k, n]) => ({ n, txt: k === 'sin voltaje' ? 'Sin voltaje' : `De ${k}`, color: '#e879f9' })),
        yaEstaban && { n: yaEstaban, txt: 'Ya estaban subidos', sub: 'Mismo contrato en una ruta especial anterior: no se repiten' },
      ].filter(Boolean),
      revisar: [
        { n: sinPunto.length, txt: `no ${una(sinPunto.length, 'está', 'están')} en el padrón: ${hayClave ? 'se ubican por dirección con Google (aproximado)' : 'entran sin punto en el mapa'}`, lista: sinPunto },
        { n: r.repetidas, txt: una(r.repetidas, 'repetido en el archivo: se toma el primero', 'repetidos en el archivo: se toma el primero') },
      ],
      boton: nuevas.length ? `Subir ${nuevas.length} ${una(nuevas.length, 'medidor', 'medidores')}` : '',
      alCargar: async avance => {
        // Por dirección (Google), solo calle / colonia / población, nunca el nombre
        const faltan = nuevas.filter(o => !o.latitud);
        if (faltan.length && hayClave) {
          const res = await geocodificar(faltan.map(o => ({ consultas: [
            `${[o.calle, o.numero].filter(Boolean).join(' ')}, ${o.distrito}, ${o.poblacion}, El Salvador`,
            `${o.distrito}, ${o.poblacion}, El Salvador`,
          ] })), (i, t) => avance(`Ubicando por dirección ${i}/${t}…`));
          res.forEach((u, i) => { if (u) { Object.assign(faltan[i], { latitud: u.lat, longitud: u.lng, ubicacionAprox: true, ubicacionTipo: u.tipo || 'direccion' }); google++; } });
        }
        avance('Guardando…');
        const ahora = firebase.firestore.Timestamp.now();
        await guardarLotes(db, nuevas.map((o, k) => b => b.set(refs[k], {
          ...o, latitud: o.latitud ?? null, longitud: o.longitud ?? null,
          pareja: null, estadoCampo: null, actualizadaDelsur: false, generadaEnCampo: false, urgente: false,
          importadaEn: ahora, creadaPor: session.displayName || '',
        })), avance);
        const sin = nuevas.length - padron - google;
        toast(`Ruta especial: ${nuevas.length} medidores · ${padron} ubicados por el padrón${google ? ` · ${google} por dirección` : ''}${sin ? ` · ${sin} sin ubicar` : ''}`, sin ? 'warn' : 'ok', 7000);
        alTerminar?.();
      },
    });
  } catch (err) { v.error(err.message); }
}

/** Descarga la ruta especial en su mismo Excel (hojas 240V / 120V) con el estado de cada medidor. */
export async function descargarEspecial() {
  try {
    await cargarXLSX();
    const snap = await db.collection('cambios_ordenes').where('especial', '==', true).get();
    const ordenes = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (!ordenes.length) { toast('No hay ruta especial subida', 'warn'); return; }
    const hoy = new Date().toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' }).replace(/\//g, '-');
    window.XLSX.writeFile(libroEspecial(ordenes, window.XLSX), `Ruta_especial_${hoy}.xlsx`);
    const hechas = ordenes.filter(o => o.estadoCampo === 'hecha' || o.estadoCampo === 'aprobada').length;
    toast(`Descargando ${ordenes.length} medidores (${hechas} realizados)`, 'ok');
  } catch (err) {
    console.error('[especial] descargar:', err);
    toast('No se pudo descargar: ' + err.message, 'error');
  }
}
