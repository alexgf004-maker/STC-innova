/**
 * js/views/mantenimiento_formato.js
 * Hoja para llenar el formato de finalización de una subestación (ver
 * js/mantenimiento_formato.js). Se abre:
 *   - sola, al cerrar la jornada con "Trabajo terminado" (encargado de la cuadrilla);
 *   - desde el Inicio del técnico, mientras un trabajo terminado no tenga formato;
 *   - desde la oficina (Trabajos), para llenarlo, corregirlo o bajar el PDF.
 * Viene prellenado con lo que se marcó en las jornadas del trabajo (SI); lo demás
 * se marca NO o N/A. Firma el jefe de faena (obligatoria en el teléfono) y, si
 * está presente, el supervisor (si no, en el PDF queda la línea para firmarlo a mano).
 * Mientras se llena queda un borrador en el teléfono.
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { abrirPad } from '../firma_pad.js';
import { COL_JORNADAS, COL_TRABAJOS, PUNTOS_FORMATO, fechaTexto } from '../mantenimiento_comun.js';
import { HORA_FORMATO, prellenar, faltaEnFormato } from '../mantenimiento_formato.js';

const ID = 'mn-hoja-formato';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  firma: '<path d="M3 17c3-4 5-9 7-9s-1 9 2 9 3-5 5-5 2 3 4 3"/><line x1="3" y1="21" x2="21" y2="21"/>',
  doc: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
};
const BORRADOR = id => `mant_formato_borrador_${id}`;

export function cerrarHojaFormato() { document.getElementById(ID)?.remove(); }

/** Abre el PDF en una pestaña abierta en el mismo toque (si no, el teléfono la bloquea). */
export async function verPdfFormato(t) {
  const ventana = /Android/i.test(navigator.userAgent || '') ? null : (() => { try { return window.open('', '_blank'); } catch { return null; } })();
  try { await (await import('../mantenimiento_formato.js')).descargarFormatoSubPdf(t, { abrir: true, ventana }); }
  catch (err) { try { ventana?.close(); } catch {} toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
}

// Las jornadas del trabajo (una por una: el técnico solo puede leer las suyas o
// en las que va; la oficina, todas)
async function jornadasDe(t, oficina) {
  if (oficina) {
    const snap = await db.collection(COL_JORNADAS).where('trabajoId', '==', t.id).get();
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }
  const l = await Promise.all((t.jornadas || []).map(id => db.collection(COL_JORNADAS).doc(id).get().then(s => (s.exists ? { id: s.id, ...s.data() } : null)).catch(() => null)));
  return l.filter(Boolean);
}

/**
 * Abre el formato del trabajo `trabajo` ({ id, ... }). `cfg`: la config del área
 * (para el nombre del encargado). onGuardado(trabajo) al guardarlo.
 */
export async function abrirFormato({ session, trabajo, cfg = null, onGuardado }) {
  cerrarHojaFormato();
  const oficina = session.role === 'admin' || session.role === 'asistente';
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>Formato de finalización</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(trabajo.subestacion || '')}</div>
        </div>
        <button class="mn-icono" id="mnf2-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body" id="mnf2-cuerpo"><div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div></div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarHojaFormato(); });
  el.querySelector('#mnf2-x').onclick = cerrarHojaFormato;

  // El trabajo al día y sus jornadas
  let t = trabajo, js = [];
  try {
    const s = await db.collection(COL_TRABAJOS).doc(trabajo.id).get();
    if (s.exists) t = { id: s.id, ...s.data() };
  } catch (err) { console.warn('[formato] trabajo:', err.message); }
  try { js = await jornadasDe(t, oficina); } catch (err) { console.warn('[formato] jornadas:', err.message); }
  if (!el.isConnected) return;
  js.sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  const dias = [...new Set([...(t.dias || []), ...js.map(j => j.fecha)])].filter(Boolean).sort();
  const inicio = t.inicio || dias[0] || '', fin = t.fin || dias[dias.length - 1] || inicio;

  // Lo guardado, o el borrador, o prellenado desde las jornadas
  let st;
  try { st = JSON.parse(localStorage.getItem(BORRADOR(t.id)) || 'null'); } catch { st = null; }
  if (!st) {
    if (t.formato) st = JSON.parse(JSON.stringify(t.formato));
    else {
      const pre = prellenar(js);
      const encargado = cfg?.encargado?.nombre || (!oficina ? session.displayName : '') || js[js.length - 1]?.creadaPorNombre || '';
      st = { jefeFaena: encargado, hora: HORA_FORMATO, charla: pre.charla, puntos: pre.puntos, comentarios: '', firmaJefe: null, supervisor: null };
    }
  }
  // Por si la lista cambió: un punto por cada uno del formato, en su orden
  st.puntos = PUNTOS_FORMATO.slice(1).map(nombre => ({ nombre, v: (st.puntos || []).find(p => p.nombre === nombre)?.v || '' }));
  const prellenados = new Set(prellenar(js).puntos.filter(p => p.v).map(p => p.nombre));
  const guardarBorrador = () => { try { localStorage.setItem(BORRADOR(t.id), JSON.stringify(st)); } catch {} };

  const cuerpo = el.querySelector('#mnf2-cuerpo');
  const bloque = (n, titulo, html, meta = '', id = '') => `
    <div class="mn-bloque"${id ? ` id="${id}"` : ''}>
      <div class="mn-bloque-cab"><span class="mn-num">${n}</span><div class="mn-bloque-tit">${titulo}</div>${meta ? `<span class="mn-bloque-meta">${meta}</span>` : ''}</div>
      ${html}
    </div>`;
  const opc = (k, i, v, conNA) => `<div class="mn-seg mn-sn-par" data-k="${k}" data-i="${i}">
      <button type="button" class="mn-sn si ${v === 'si' ? 'on' : ''}" data-v="si">SI</button>
      <button type="button" class="mn-sn no ${v === 'no' ? 'on' : ''}" data-v="no">NO</button>
      ${conNA ? `<button type="button" class="mn-sn na ${v === 'na' ? 'on' : ''}" data-v="na">N/A</button>` : ''}</div>`;
  const clase = v => (v === 'si' ? 'si' : v === 'no' ? 'no' : v === 'na' ? 'na' : '');
  const firmaHtml = (f, id, quien) => f?.imagen
    ? `<img class="mt-firma-img" src="${esc(f.imagen)}" alt="Firma"/><button type="button" class="btn-action outline" id="${id}" style="margin-top:8px;height:36px;font-size:12px">Firmar de nuevo</button>`
    : `<button type="button" class="btn-action mn" id="${id}">${svg(ICO.firma, 16)}Firma ${quien}</button>`;
  const contar = () => {
    const n = (st.charla ? 1 : 0) + st.puntos.filter(p => p.v).length;
    const m = cuerpo.querySelector('#mnf2-n');
    if (m) m.textContent = `${n} de 32`;
  };

  const pintar = () => {
    cuerpo.innerHTML = `
      ${t.formato ? `<button class="btn-action outline" id="mnf2-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}Ver el formato (PDF)</button>` : ''}
      ${bloque(1, 'Datos', `
        <div class="mn-fila"><span>Subestación</span><b>${esc(t.subestacion || '')}</b></div>
        <div class="mn-fila"><span>Inicio del trabajo</span><b>${esc(fechaTexto(inicio))}</b></div>
        <div class="mn-fila"><span>Finalización</span><b>${esc(fechaTexto(fin))}</b></div>
        <label class="mn-nota" style="display:block;margin:12px 0 4px">Jefe de faena</label>
        <input class="form-input" id="mnf2-jefe" value="${esc(st.jefeFaena)}" placeholder="Nombre del jefe de faena"/>
        <label class="mn-nota" style="display:block;margin:10px 0 4px">Hora</label>
        <input class="form-input" id="mnf2-hora" value="${esc(st.hora)}" placeholder="${HORA_FORMATO}"/>`)}
      ${bloque(2, 'I - Seguridad', `
        <div class="mn-ck ${clase(st.charla)}" style="flex-wrap:wrap"><div class="mn-ck-txt">1. Charla de seguridad</div>${opc('c', 0, st.charla, false)}</div>`)}
      ${bloque(3, 'II - Mantenimiento', `
        <div class="mn-nota" style="margin:-6px 0 10px">${prellenados.size ? `Lo que marcaron en las jornadas ya viene en <b>SI</b> (${prellenados.size}). ` : ''}Marca cada punto: SI, NO o N/A (no aplica).</div>
        ${st.puntos.map((p, i) => `<div class="mn-ck ${clase(p.v)} con-na" style="flex-wrap:wrap" data-fila="${i}">
          <div class="mn-ck-txt">${i + 2}. ${esc(p.nombre)}</div>${opc('p', i, p.v, true)}</div>`).join('')}`, '<span id="mnf2-n"></span>')}
      ${bloque(4, 'Comentarios', `
        <textarea class="form-input" id="mnf2-com" rows="4" placeholder="Lo que haya que dejar anotado en el formato" style="resize:vertical">${esc(st.comentarios)}</textarea>`)}
      ${bloque(5, 'Firmas', `
        <div class="mn-nota" style="margin:-6px 0 8px">Jefe de faena</div>
        ${firmaHtml(st.firmaJefe, 'mnf2-fj', 'del jefe de faena')}
        <div class="mn-nota" style="margin:16px 0 4px">Supervisor (si está presente; si no, firma a mano en el PDF impreso)</div>
        <input class="form-input" id="mnf2-sup-nombre" value="${esc(st.supervisor?.nombre || '')}" placeholder="Nombre del supervisor (opcional)" style="margin-bottom:8px"/>
        ${firmaHtml(st.supervisor, 'mnf2-fs', 'del supervisor')}`)}
      <div class="mn-pie">
        <button class="btn-primary full" id="mnf2-guardar">${svg(ICO.check, 16)}<span style="margin-left:6px">Guardar formato</span></button>
      </div>`;
    contar();
    ligar();
  };

  const ligar = () => {
    cuerpo.querySelector('#mnf2-pdf')?.addEventListener('click', () => verPdfFormato(t));
    cuerpo.querySelector('#mnf2-jefe').oninput = e => { st.jefeFaena = e.target.value; guardarBorrador(); };
    cuerpo.querySelector('#mnf2-hora').oninput = e => { st.hora = e.target.value; guardarBorrador(); };
    cuerpo.querySelector('#mnf2-com').oninput = e => { st.comentarios = e.target.value; guardarBorrador(); };
    cuerpo.querySelector('#mnf2-sup-nombre').oninput = e => {
      st.supervisor = { ...(st.supervisor || {}), nombre: e.target.value };
      guardarBorrador();
    };
    cuerpo.querySelectorAll('.mn-sn-par').forEach(par => par.querySelectorAll('button').forEach(b => b.onclick = () => {
      const v = b.dataset.v, i = +par.dataset.i;
      if (par.dataset.k === 'c') st.charla = v; else st.puntos[i].v = v;
      par.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
      const fila = par.closest('.mn-ck');
      fila.classList.remove('si', 'no', 'na', 'falta');
      fila.classList.add(clase(v));
      contar();
      guardarBorrador();
    }));
    cuerpo.querySelector('#mnf2-fj').onclick = () => abrirPad(st.jefeFaena || 'Jefe de faena', imagen => {
      st.firmaJefe = { nombre: st.jefeFaena || '', imagen, firmadoEn: Date.now() };
      guardarBorrador(); pintar();
    });
    cuerpo.querySelector('#mnf2-fs').onclick = () => abrirPad(st.supervisor?.nombre || 'Supervisor', imagen => {
      st.supervisor = { nombre: st.supervisor?.nombre || '', imagen, firmadoEn: Date.now() };
      guardarBorrador(); pintar();
    });
    cuerpo.querySelector('#mnf2-guardar').onclick = guardar;
  };

  const guardar = async () => {
    const falta = faltaEnFormato(st);
    if (falta) {
      toast(falta, 'warn');
      const i = st.charla ? st.puntos.findIndex(p => !p.v) : -1;
      const fila = st.charla ? cuerpo.querySelector(`[data-fila="${i}"]`) : cuerpo.querySelector('.mn-ck');
      fila?.classList.add('falta');
      fila?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (!String(st.jefeFaena || '').trim()) { toast('Escribe el nombre del jefe de faena', 'warn'); return; }
    if (!oficina && !st.firmaJefe?.imagen) { toast('Falta la firma del jefe de faena', 'warn'); cuerpo.querySelector('#mnf2-fj')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    const sup = st.supervisor && (st.supervisor.imagen || String(st.supervisor.nombre || '').trim())
      ? { nombre: String(st.supervisor.nombre || '').trim(), imagen: st.supervisor.imagen || '', firmadoEn: st.supervisor.firmadoEn || null } : null;
    const formato = {
      jefeFaena: String(st.jefeFaena).trim(), hora: String(st.hora || '').trim() || HORA_FORMATO,
      charla: st.charla, puntos: st.puntos.map(p => ({ nombre: p.nombre, v: p.v })),
      comentarios: String(st.comentarios || '').trim(),
      firmaJefe: st.firmaJefe?.imagen ? { nombre: String(st.jefeFaena).trim(), imagen: st.firmaJefe.imagen, firmadoEn: st.firmaJefe.firmadoEn || Date.now() } : null,
      supervisor: sup,
      llenadoPor: session.uid, llenadoPorNombre: session.displayName || '', llenadoEn: Date.now(),
    };
    // Sin await: sin señal Firestore lo deja en el teléfono y lo manda al volver
    db.collection(COL_TRABAJOS).doc(t.id).update({ formato })
      .catch(err => toast('No se pudo guardar el formato: ' + (err.code === 'permission-denied' ? 'falta el permiso' : err.message), 'error', 7000));
    try { localStorage.removeItem(BORRADOR(t.id)); } catch {}
    t = { ...t, formato, inicio, fin };
    toast('Formato guardado', 'ok');
    onGuardado?.(t);
    pintar();
    cuerpo.scrollTop = 0;
    el.querySelector('.sheet-body')?.scrollTo?.({ top: 0 });
  };

  pintar();
}
