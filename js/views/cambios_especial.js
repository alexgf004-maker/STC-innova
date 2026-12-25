/**
 * js/views/cambios_especial.js
 * Oficina: subir el Excel de la ruta especial de Cambio de medidores (ver
 * js/especiales.js). Muestra qué entra, ubica cada medidor (padrones por NC o
 * medidor; si no, por dirección con Google) y crea las órdenes sin asignar.
 * Las que ya estaban (mismo NC en otra ruta especial) no se repiten.
 * También la descarga en su mismo formato (descargarEspecial).
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { leerExcelEspecial, libroEspecial } from '../especiales.js';
import { cargarIndiceUbicaciones, ubicarPorCodigos } from '../ubicaciones.js';
import { geocodificar, leerClave } from '../geocodificar.js';
import { cargarXLSX } from '../libs.js';

const ID = 'sheet-cm-especial';
const esc = v => escapeHtml(v == null ? '' : String(v));

export function cerrarImportEspecial() { document.getElementById(ID)?.remove(); }

/** alTerminar(): para recargar las órdenes después de subirlas. */
export function abrirImportEspecial({ session, alTerminar }) {
  cerrarImportEspecial();
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:92vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title">Subir ruta especial</div>
      <div class="sheet-body">
        <div style="font-size:12px;color:var(--text-4);margin-bottom:14px;line-height:1.6">
          Excel de la ruta especial (hojas <strong>240V</strong> y <strong>120V</strong>, con Contrato y Medidor). Entran sin asignar,
          en el mapa como <strong>rombo con el voltaje</strong>. No toca el resto del mapa.
        </div>
        <div class="import-dropzone" id="esp-drop">
          <p>Toca para seleccionar el Excel</p>
          <span>.xlsx · .xls</span>
        </div>
        <input type="file" id="esp-file" accept=".xlsx,.xlsm,.xls" style="display:none"/>
        <div id="esp-info" style="margin-top:12px"></div>
        <div id="esp-error" class="form-error"></div>
        <button class="btn-primary full" id="esp-ok" style="display:none;margin-top:12px"><span id="esp-ok-lbl">Subir</span></button>
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarImportEspecial(); });
  const $ = s => el.querySelector(s);
  const error = t => { $('#esp-error').textContent = t || ''; $('#esp-error').style.display = t ? 'block' : 'none'; };
  let plan = null;

  $('#esp-drop').onclick = () => $('#esp-file').click();
  $('#esp-file').onchange = e => {
    const file = e.target.files[0];
    if (!file) return;
    error(''); plan = null; $('#esp-ok').style.display = 'none';
    const lector = new FileReader();
    lector.onload = async evt => {
      let r;
      try { await cargarXLSX(); r = leerExcelEspecial(window.XLSX.read(evt.target.result, { type: 'array' }), window.XLSX); }
      catch (err) { error('No se pudo leer el archivo: ' + err.message); return; }
      if (r.error) { error(r.error); return; }
      $('#esp-info').innerHTML = '<div class="import-info-box"><div class="import-info-label">Comparando con lo que ya está…</div></div>';
      try {
        const snap = await db.collection('cambios_ordenes').where('especial', '==', true).get();
        const ya = new Set(snap.docs.map(d => String(d.data().nc || '')));
        const nuevas = r.data.filter(o => !ya.has(o.nc)).map(o => ({ ...o, rutaEspecial: file.name }));
        plan = { nuevas, yaEstaban: r.data.length - nuevas.length, hojas: r.hojas, repetidas: r.repetidas, archivo: file.name };
        try { plan.hayClave = !!(await leerClave()); } catch { plan.hayClave = false; }
        pintarPlan();
      } catch (err) { error('No se pudo comparar con las órdenes actuales: ' + err.message); }
    };
    lector.readAsArrayBuffer(file);
  };

  const fila = (n, txt, sub, color) => `
    <div style="display:flex;gap:12px;align-items:flex-start;padding:9px 0;border-bottom:1px solid var(--border)">
      <div style="min-width:46px;text-align:right;font-size:18px;font-weight:600;color:${color}">${n}</div>
      <div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600">${txt}</div>${sub ? `<div style="font-size:11.5px;color:var(--text-3);margin-top:2px">${sub}</div>` : ''}</div>
    </div>`;
  function pintarPlan() {
    const p = plan;
    const porV = {};
    p.nuevas.forEach(o => { const k = o.voltaje ? o.voltaje + 'V' : 'Sin voltaje'; porV[k] = (porV[k] || 0) + 1; });
    $('#esp-info').innerHTML = `
      <div style="font-size:11px;color:var(--text-4);margin-bottom:6px">${esc(p.archivo)} · ${p.hojas.map(h => `${esc(h.nombre)}: ${h.filas}`).join(' · ')}</div>
      ${fila(p.nuevas.length, 'Medidores nuevos', Object.entries(porV).map(([k, n]) => `${n} de ${esc(k)}`).join(' · ') || 'Ninguno', '#e879f9')}
      ${p.yaEstaban ? fila(p.yaEstaban, 'Ya estaban subidos', 'Mismo contrato en una ruta especial anterior: no se repiten', 'var(--text-3)') : ''}
      ${p.repetidas ? fila(p.repetidas, 'Repetidos en el archivo', 'Se toma el primero', 'var(--text-3)') : ''}
      <div style="font-size:11.5px;color:var(--text-3);margin-top:10px;line-height:1.5">
        Se ubican con el padrón (por contrato o medidor)${p.hayClave ? '; los que no estén, por dirección con Google (aproximado)' : '. Sin clave de Google, los que no estén en el padrón entran sin punto en el mapa'}.
      </div>`;
    $('#esp-ok').style.display = p.nuevas.length ? '' : 'none';
    $('#esp-ok-lbl').textContent = `Subir ${p.nuevas.length} medidor${p.nuevas.length !== 1 ? 'es' : ''}`;
  }

  $('#esp-ok').onclick = async () => {
    if (!plan?.nuevas.length) return;
    const btn = $('#esp-ok'), lbl = $('#esp-ok-lbl');
    btn.disabled = true;
    const nuevas = plan.nuevas;
    let padron = 0, google = 0;
    try {
      // 1) Padrones: por contrato o medidor del cliente
      lbl.textContent = 'Buscando en el padrón…';
      try {
        const r = await cargarIndiceUbicaciones(idx => nuevas.some(o => !ubicarPorCodigos(idx, { nc: o.nc, medidor: o.serieActual })));
        nuevas.forEach(o => {
          const u = ubicarPorCodigos(r.indice, { nc: o.nc, medidor: o.serieActual });
          if (!u) return;
          Object.assign(o, { latitud: u.lat, longitud: u.lng });
          if (!u.exacta) Object.assign(o, { ubicacionAprox: true, ubicacionTipo: u.fuente });
          padron++;
        });
      } catch (err) { console.warn('[especial] padrón:', err.message); }
      // 2) Por dirección (Google), solo calle / colonia / población, nunca el nombre
      const faltan = nuevas.filter(o => !o.latitud);
      if (faltan.length && plan.hayClave) {
        const res = await geocodificar(faltan.map(o => ({ consultas: [
          `${[o.calle, o.numero].filter(Boolean).join(' ')}, ${o.distrito}, ${o.poblacion}, El Salvador`,
          `${o.distrito}, ${o.poblacion}, El Salvador`,
        ] })), (i, t) => { lbl.textContent = `Ubicando por dirección ${i}/${t}…`; });
        res.forEach((u, i) => { if (u) { Object.assign(faltan[i], { latitud: u.lat, longitud: u.lng, ubicacionAprox: true, ubicacionTipo: u.tipo || 'direccion' }); google++; } });
      }
      // 3) Guardar
      lbl.textContent = 'Guardando…';
      const ahora = firebase.firestore.Timestamp.now();
      const col = db.collection('cambios_ordenes');
      for (let i = 0; i < nuevas.length; i += 400) {
        const batch = db.batch();
        nuevas.slice(i, i + 400).forEach(o => batch.set(col.doc(), {
          ...o, latitud: o.latitud ?? null, longitud: o.longitud ?? null,
          pareja: null, estadoCampo: null, actualizadaDelsur: false, generadaEnCampo: false, urgente: false,
          importadaEn: ahora, creadaPor: session.displayName || '',
        }));
        await batch.commit();
      }
      const sin = nuevas.length - padron - google;
      toast(`Ruta especial: ${nuevas.length} medidores · ${padron} ubicados por el padrón${google ? ` · ${google} por dirección` : ''}${sin ? ` · ${sin} sin ubicar` : ''}`, sin ? 'warn' : 'ok', 7000);
      cerrarImportEspecial();
      alTerminar?.();
    } catch (err) {
      console.error('[especial] subir:', err);
      error(`Error: ${err.message}. Lo que alcanzó a guardarse queda; puedes volver a subir el archivo (no se repite).`);
      btn.disabled = false; lbl.textContent = 'Reintentar';
    }
  };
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
