/**
 * js/views/mantenimiento_jornada.js
 * Hoja de la jornada de Mantenimiento no eléctrico (la llena el encargado de
 * la cuadrilla). Es el "Resumen al final de la jornada" de papel:
 *   subestación y su encargado/a (uno del personal presente ese día; por
 *   defecto quien la registra), fecha, llegada y salida, actividades (lista
 *   para marcar + otras escritas), fotos (con su hora), observaciones, el
 *   personal presente y cómo quedó el trabajo (sigue otro día / terminado).
 *
 * Trabajo de varios días: cada día es una jornada; las jornadas de una misma
 * subestación se juntan en un trabajo (mantenimiento_trabajos) mientras siga
 * "en curso", y la jornada sabe qué día es ("Día 2"). Al cerrar, el encargado
 * dice si el trabajo sigue o quedó terminado.
 *
 * Firmas: el personal son los usuarios asignados hoy a Mantenimiento (la
 * jornada nueva los trae marcados; no se cierra hasta que firmen todos); cada
 * uno firma desde SU teléfono (abrirParaFirmar, desde su inicio). El encargado
 * firma aquí mismo. Quien no tiene usuario va en "Otros", sin firma.
 *
 * Se guarda sola mientras se llena (sin señal queda en el teléfono y Firestore
 * la manda al volver). La jornada se crea al elegir la subestación; las fotos
 * van por la cola de mantenimiento_fotos.js.
 *
 * Exporta: abrirJornada({ session, cfg, id, datos }), abrirParaFirmar({ session, jornada }),
 *          vincularTrabajo(session, id, jornada), cerrarHojaJornada()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { mejorarSelects } from '../selector.js';
import { abrirPad } from '../firma_pad.js';
import { COL_JORNADAS, COL_FIRMAS, COL_TRABAJOS, idFirma, claveDia, fechaLarga, horaTexto, listaActividades, personalAsignado, textoDia } from '../mantenimiento_comun.js';
import { agregarFotos, pendientesDe, urlFoto, borrarFoto, alCambiar, ultimoError, fechaBorrado, procesar } from '../mantenimiento_fotos.js';

const ID = 'mn-hoja-jornada';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  camara: '<path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>',
  galeria:'<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  firma:  '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
  nube:   '<polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
};
const FV = () => firebase.firestore.FieldValue;
const ahoraHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const uidsDe = personal => (personal || []).filter(p => p.uid).map(p => p.uid);

let st_ = null;   // estado de la hoja abierta

export function cerrarHojaJornada() {
  if (st_) {
    guardarYa();
    st_.offs.forEach(f => { try { f(); } catch {} });
    st_.urls.forEach(u => URL.revokeObjectURL(u));
    st_ = null;
  }
  ['mn-firma', 'mn-visor', ID].forEach(id => document.getElementById(id)?.remove());
}

function hoja(titulo, sub, badge) {
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>${titulo}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${sub}</div>
        </div>
        <span id="mnj-estado">${badge || ''}</span>
        <button id="mnj-x" class="mn-icono" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body" id="mnj-cuerpo"></div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarHojaJornada(); });
  el.querySelector('#mnj-x').onclick = () => cerrarHojaJornada();
  return el;
}

/**
 * Abre la jornada. Sin `id` es una nueva (se crea al elegir subestación).
 * `datos`: la jornada tal como está (de la lista), para pintar sin esperar.
 */
export function abrirJornada({ session, cfg, id = null, datos = null }) {
  // Una jornada nueva solo la inicia el encargado de la cuadrilla que nombró la oficina
  if (!id && cfg?.encargado && cfg.encargado.uid !== session.uid) {
    toast(`La jornada la inicia ${cfg.encargado.nombre || 'el encargado de la cuadrilla'}`, 'warn');
    return;
  }
  cerrarHojaJornada();
  const yo = { uid: session.uid, nombre: session.displayName || 'Encargado' };
  const j = datos ? JSON.parse(JSON.stringify({ ...datos, creadaEn: null, cerradaEn: null, reabiertaEn: null })) : {
    fecha: claveDia(), subestacionId: '', subestacion: '', encargadoSubestacion: yo.nombre, encargadoSubestacionUid: yo.uid,
    llegada: ahoraHHMM(), salida: '', actividades: [], otrasActividades: '', observaciones: '',
    personal: [yo], personalUids: [yo.uid], fotos: [], estado: 'abierta', trabajoEstado: '',
  };
  st_ = {
    session, cfg, j, id: id || db.collection(COL_JORNADAS).doc().id, creada: !!id,
    editable: (j.estado || 'abierta') === 'abierta', firmas: {}, elegibles: null, pendientes: [], urls: [], offs: [], tm: null,
  };
  hoja('Resumen de la jornada', esc(fechaLarga(j.fecha)));
  pintar();
  if (st_.creada) escucharJornada();
  st_.offs.push(alCambiar(() => refrescarFotos()));
  refrescarFotos();
  const s = st_;
  personalAsignado().then(l => {
    if (st_ !== s) return;
    s.elegibles = l;
    // Jornada nueva: vienen marcados todos los asignados hoy (se desmarca a quien no vino)
    if (!id && !s.tocoPersonal) {
      s.j.personal = [yo, ...l.filter(u => u.uid !== yo.uid).map(u => ({ uid: u.uid, nombre: u.nombre }))];
      s.j.personalUids = uidsDe(s.j.personal);
      if (s.creada) guardar(true);
    }
    pintarPersonal();
  })
    .catch(err => { if (st_ === s) { s.elegibles = []; s.errorPersonal = err.message; pintarPersonal(); } });
}

// La jornada en vivo: solo se toman las fotos, el estado y el día del trabajo
// (lo que cambia fuera del formulario); lo que la persona escribe no se pisa.
// También las firmas que el personal hace desde sus teléfonos.
function escucharJornada() {
  const s = st_;
  if (s.escuchando) return;
  s.escuchando = true;
  s.offs.push(db.collection(COL_JORNADAS).doc(s.id).onSnapshot(snap => {
    if (st_ !== s || !snap.exists) return;
    const d = snap.data();
    s.j.fotos = d.fotos || [];
    if (d.diaTrabajo && d.diaTrabajo !== s.j.diaTrabajo) { s.j.diaTrabajo = d.diaTrabajo; s.j.trabajoId = d.trabajoId; pintarTrabajo(); }
    if ((d.estado || 'abierta') !== s.j.estado) { s.j.estado = d.estado; s.editable = d.estado === 'abierta'; pintar(); }
    refrescarFotos();
  }, err => console.warn('[mant jornada]', err.message)));
  s.offs.push(db.collection(COL_FIRMAS).where('jornadaId', '==', s.id).where('creadaPor', '==', s.session.uid).onSnapshot(snap => {
    if (st_ !== s) return;
    s.firmas = {};
    snap.docs.forEach(d => { const x = d.data(); s.firmas[x.uid] = x; });
    pintarPersonal();
  }, err => console.warn('[mant firmas]', err.message)));
}

// ── Pintar ────────────────────────────────────────
function pintar() {
  const s = st_, j = s.j, ed = s.editable;
  const dis = ed ? '' : 'disabled';
  document.getElementById('mnj-estado').innerHTML = j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : ed ? '<span class="estado-badge ok">Se guarda sola</span>' : '<span class="estado-badge info">Abierta</span>';
  const subs = s.cfg.subestaciones;
  const enLista = subs.some(x => x.id === j.subestacionId);
  const otra = !!j.subestacion && !enLista;
  // Botón que abre la cámara o la galería con input.click(): un <label> con el
  // input escondido (display:none) no abría nada en algunos teléfonos.
  const fotoBtn = (captura, icono, txt) => `<button type="button" class="mn-foto-btn ${j.subestacion ? '' : 'off'}" data-foto-btn="${captura ? 'cam' : 'gal'}">${svg(icono, 18)}<span>${txt}</span></button>
    <input type="file" class="mn-file" data-foto-input="${captura ? 'cam' : 'gal'}" accept="image/*" ${captura ? 'capture="environment"' : 'multiple'} tabindex="-1" aria-hidden="true"/>`;
  // Bloques numerados (mismo diseño que la revisión de vehículo)
  const bloque = (n, titulo, cuerpo, meta = '', id = '') => `
    <div class="mn-bloque"${id ? ` id="${id}"` : ''}>
      <div class="mn-bloque-cab"><span class="mn-num">${n}</span><div class="mn-bloque-tit">${titulo}</div>${meta}</div>
      ${cuerpo}
    </div>`;
  // Rediseño A: con la subestación, el encargado y la llegada ya puestos, el
  // bloque queda plegado con su resumen y un visto (tocarlo lo vuelve a abrir)
  const datosListos = !!j.subestacion && !!j.encargadoSubestacion && !!j.llegada;
  const plegar1 = datosListos && s.bloque1Abierto !== true;
  const resumen1 = [j.subestacion, j.encargadoSubestacion].filter(Boolean).map(esc).join(' · ')
    + (j.llegada ? ` · ${esc(j.llegada)}–${esc(j.salida || '')}` : '');
  document.getElementById('mnj-cuerpo').innerHTML = `
    ${bloque(1, `Subestación y encargado${datosListos ? `<div class="mn-bloque-res">${resumen1}</div>` : ''}`, `
      <select class="form-input" id="mnj-sub" data-titulo="Subestación" ${dis}>
        <option value="">Elige la subestación…</option>
        ${subs.map(x => `<option value="${esc(x.id)}" ${x.id === j.subestacionId ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}
        <option value="__otra" ${otra ? 'selected' : ''}>Otra (escribirla)</option>
      </select>
      <input class="form-input" id="mnj-sub-otra" placeholder="Nombre de la subestación" value="${otra ? esc(j.subestacion) : ''}" style="margin-top:8px;${otra ? '' : 'display:none'}" ${dis}/>
      ${!subs.length ? '<div class="mn-nota">La oficina todavía no ha cargado la lista de subestaciones: escríbela con "Otra".</div>' : ''}
      <div id="mnj-trabajo"></div>
      <div class="form-label" style="margin-top:14px">Encargado/a de la subestación</div>
      <select class="form-input" id="mnj-enc" data-titulo="Encargado/a de la subestación" ${dis}></select>
      <div class="mn-nota">Uno de los que vinieron hoy (se marcan en Personal).</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px">
        <div><div class="form-label">Llegada</div><input class="form-input" type="time" id="mnj-llegada" value="${esc(j.llegada)}" ${dis}/></div>
        <div><div class="form-label">Salida</div><input class="form-input" type="time" id="mnj-salida" value="${esc(j.salida)}" ${dis}/></div>
      </div>`, datosListos ? `<span class="mn-visto">${svg(ICO.check, 14)}</span>` : '', 'mnj-b-sub')}

    ${bloque(2, 'Actividades', `
      <div class="mn-acts" id="mnj-acts">
        ${[...new Set([...s.cfg.actividades, ...(j.actividades || [])])].map(a => `<div class="select-chip ${(j.actividades || []).includes(a) ? 'active' : ''}" data-act="${esc(a)}">${esc(a)}</div>`).join('')}
      </div>
      <textarea class="form-input" id="mnj-otras" rows="2" placeholder="Otras actividades (una por línea)" style="margin-top:10px;resize:vertical" ${dis}>${esc(j.otrasActividades)}</textarea>`, `<span class="mn-bloque-meta" id="mnj-nacts">${(j.actividades || []).length} marcada${(j.actividades || []).length === 1 ? '' : 's'}</span>`, 'mnj-b-act')}

    ${bloque(3, 'Fotos', `
      ${ed ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:6px">
        ${fotoBtn(true, ICO.camara, 'Tomar foto')}${fotoBtn(false, ICO.galeria, 'Galería')}
      </div>
      <div class="mn-nota" id="mnj-fotos-nota">${j.subestacion ? 'Toma las fotos durante el día. Cada una queda con su hora; sin señal se guardan en el teléfono y suben solas.' : 'Elige la subestación para poder tomar fotos.'}</div>` : ''}
      <div id="mnj-fotos" class="mn-fotos"></div>
      <div id="mnj-fotos-estado" class="mn-nota"></div>`, '<span class="mn-bloque-meta" id="mnj-nfotos"></span>', 'mnj-b-fotos')}

    ${bloque(4, 'Observaciones', `
      <textarea class="form-input" id="mnj-obs" rows="3" placeholder="Ej: Se trabajó con normalidad según indicaciones" style="resize:vertical" ${dis}>${esc(j.observaciones)}</textarea>`)}

    ${bloque(5, 'Personal y firmas', `
      <div class="mn-nota" style="margin:-6px 0 10px">Vienen marcados todos los asignados hoy: desmarca a quien no vino. Todos los marcados tienen que firmar antes de cerrar; cada uno firma desde su teléfono (le aparece en su Inicio).</div>
      <div id="mnj-personal-lista"></div>
      ${ed ? `<div style="display:flex;gap:8px;margin-top:8px">
        <input class="form-input" id="mnj-otro" placeholder="Otra persona sin usuario en la app" style="flex:1"/>
        <button class="btn-action mn" id="mnj-otro-ok" style="width:auto;flex-shrink:0;padding:0 16px">Agregar</button>
      </div>` : ''}`, '', 'mnj-b-per')}

    ${bloque(6, '¿Cómo quedó el trabajo?', `
      <div class="select-row" id="mnj-trabajo-estado">
        <div class="select-chip ${j.trabajoEstado === 'sigue' ? 'active' : ''}" data-te="sigue">Sigue el próximo día</div>
        <div class="select-chip ${j.trabajoEstado === 'terminado' ? 'active' : ''}" data-te="terminado">Trabajo terminado</div>
      </div>`, '', 'mnj-b-te')}

    ${ed ? `<div class="mn-pie">
        <div class="mn-nota" style="margin:0;text-align:center">Se guarda sola mientras la llenas. Ciérrala al terminar el día.</div>
        <button class="btn-primary full" id="mnj-cerrar-jornada">${svg(ICO.check, 16)}<span style="margin-left:6px">Cerrar jornada</span></button>
      </div>`
      : `<div class="mn-nota" style="text-align:center;margin-top:16px">${j.estado === 'cerrada' ? 'Jornada cerrada. Si hay que corregir algo, pide a la oficina que la reabra.' : ''}</div>`}
  `;
  pintarTrabajo();
  pintarPersonal();
  mejorarSelects(document.getElementById('mnj-cuerpo'));
  const b1 = document.getElementById('mnj-b-sub');
  if (b1) {
    b1.classList.toggle('plegado', plegar1);
    b1.classList.toggle('listo', datosListos);
    const cab = b1.querySelector('.mn-bloque-cab');
    if (datosListos && cab) { cab.style.cursor = 'pointer'; cab.onclick = () => { s.bloque1Abierto = b1.classList.contains('plegado'); b1.classList.toggle('plegado'); }; }
  }
  ligar();
}

function pintarTrabajo() {
  const el = document.getElementById('mnj-trabajo');
  if (!el || !st_) return;
  const j = st_.j;
  el.innerHTML = j.diaTrabajo
    ? `<div class="mn-dia">${esc(textoDia(j))} del trabajo en esta subestación${j.diaTrabajo > 1 ? ' (viene de días anteriores)' : ''}</div>` : '';
}

// Encargado/a de la subestación: se elige entre el personal presente
function pintarEncargado() {
  const s = st_, sel = document.getElementById('mnj-enc');
  if (!s || !sel) return;
  const j = s.j, pres = j.personal || [];
  const actual = pres.find(p => (j.encargadoSubestacionUid && p.uid === j.encargadoSubestacionUid) || (!j.encargadoSubestacionUid && p.nombre === j.encargadoSubestacion));
  // Si quien estaba de encargado ya no está marcado, pasa al primero presente
  if (!actual && s.editable && pres.length && j.encargadoSubestacion !== pres[0].nombre) {
    j.encargadoSubestacion = pres[0].nombre; j.encargadoSubestacionUid = pres[0].uid || '';
    guardar();
  }
  const sel_ = actual || pres[0];
  const viejo = !pres.length && j.encargadoSubestacion;   // jornadas de antes o sin personal
  sel.innerHTML = pres.map(p => `<option value="${esc(p.uid || 'n:' + p.nombre)}" ${p === sel_ ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('')
    + (viejo ? `<option selected>${esc(j.encargadoSubestacion)}</option>` : '')
    + (!pres.length && !viejo ? '<option value="">Marca primero al personal presente</option>' : '');
}

function pintarPersonal() {
  const s = st_;
  if (!s) return;
  pintarEncargado();
  const cont = document.getElementById('mnj-personal-lista');
  if (!cont) return;
  const presentes = s.j.personal || [];
  const esta = p => presentes.some(x => (p.uid ? x.uid === p.uid : !x.uid && x.nombre === p.nombre));
  // Los asignados hoy + quien ya estaba marcado (aunque hoy tenga otra asignación)
  const usuarios = [...(s.elegibles || [])];
  presentes.filter(p => p.uid && !usuarios.some(u => u.uid === p.uid)).forEach(p => usuarios.push({ uid: p.uid, nombre: p.nombre }));
  const otros = presentes.filter(p => !p.uid);
  if (s.elegibles === null && !presentes.length) { cont.innerHTML = '<div class="mn-nota">Cargando el personal asignado…</div>'; return; }
  const fila = p => {
    const on = esta(p), f = p.uid && s.firmas[p.uid], soyYo = p.uid === s.session.uid;
    if (!on && !s.editable) return '';
    let estado = 'No vino hoy', accion = '';
    if (on && !p.uid) estado = 'Sin usuario en la app: no firma';
    else if (on && f) { estado = `Firmó ${horaTexto(f.firmadoEn)}`; accion = `<img class="mn-firma-mini" src="${f.imagen}" alt="Firma"${soyYo && s.editable ? ` data-firmar="${esc(p.uid)}"` : ''}/>`; }
    else if (on && soyYo) { estado = 'Falta tu firma'; accion = s.editable || s.creada ? `<button class="btn-action mn" data-firmar="${esc(p.uid)}" style="width:auto;flex-shrink:0;padding:0 12px;height:34px">${svg(ICO.firma, 14)}<span style="margin-left:5px">Firmar</span></button>` : ''; }
    else if (on) estado = s.creada ? 'Pendiente: firma desde su teléfono' : 'Firmará desde su teléfono';
    return `<div class="mn-persona ${on ? 'on' : ''}">
      <button class="mn-check" data-presente="${esc(p.uid || 'n:' + p.nombre)}" ${s.editable ? '' : 'disabled'} aria-label="Presente">${on ? svg(ICO.check, 14) : ''}</button>
      <div style="flex:1;min-width:0">
        <div style="font-size:14px;font-weight:600;color:${on ? '#fff' : 'var(--text-3)'}">${esc(p.nombre)}${soyYo ? ' <span style="font-size:11px;color:var(--text-4);font-weight:500">(tú)</span>' : ''}</div>
        <div style="font-size:11px;color:${on && p.uid && !f ? '#fbbf24' : 'var(--text-4)'}">${estado}</div>
      </div>
      ${accion}
    </div>`;
  };
  cont.innerHTML = usuarios.map(fila).join('')
    + (otros.length ? `<div class="mn-nota" style="margin:10px 0 6px">Otros</div>${otros.map(fila).join('')}` : '')
    + (s.elegibles && !s.elegibles.length ? `<div class="mn-nota">No hay más usuarios asignados hoy a Mantenimiento (se asignan en Usuarios).${s.errorPersonal ? ' ' + esc(s.errorPersonal) : ''}</div>` : '');
  cont.querySelectorAll('[data-presente]').forEach(b => b.onclick = () => {
    const k = b.dataset.presente;
    const p = k.startsWith('n:') ? { nombre: k.slice(2) } : usuarios.find(u => u.uid === k);
    if (!p) return;
    s.tocoPersonal = true;
    s.j.personal = esta(p) ? presentes.filter(x => (p.uid ? x.uid !== p.uid : x.uid || x.nombre !== p.nombre))
      : [...presentes, p.uid ? { uid: p.uid, nombre: p.nombre } : { nombre: p.nombre, sinUsuario: true }];
    s.j.personalUids = uidsDe(s.j.personal);
    pintarPersonal(); guardar(true);
  });
  cont.querySelectorAll('[data-firmar]').forEach(b => b.onclick = () => firmarYo());
  marcarListos();
}

function ligar() {
  const s = st_, c = document.getElementById('mnj-cuerpo');
  // El estado del trabajo se puede elegir mientras la jornada esté abierta
  c.querySelectorAll('[data-te]').forEach(ch => ch.onclick = () => {
    if (!s.editable) return;
    s.j.trabajoEstado = ch.dataset.te;
    c.querySelectorAll('[data-te]').forEach(x => x.classList.toggle('active', x === ch));
    guardar();
  });
  if (!s.editable) return;
  const sub = c.querySelector('#mnj-sub'), otra = c.querySelector('#mnj-sub-otra');
  sub.onchange = () => {
    otra.style.display = sub.value === '__otra' ? '' : 'none';
    const x = s.cfg.subestaciones.find(y => y.id === sub.value);
    s.j.subestacionId = x ? x.id : '';
    s.j.subestacion = x ? x.nombre : otra.value.trim();
    if (sub.value === '__otra') otra.focus();
    guardar(true);
    if (s.j.subestacion) habilitarFotos();
  };
  otra.oninput = () => { s.j.subestacionId = ''; s.j.subestacion = otra.value.trim(); guardar(); if (s.j.subestacion) habilitarFotos(); };
  otra.onchange = () => guardar(true);
  const campo = (sel, k) => { const e = c.querySelector(sel); e.oninput = () => { s.j[k] = e.value; guardar(); }; };
  c.querySelector('#mnj-enc').onchange = e => {
    const p = (s.j.personal || []).find(x => (x.uid || 'n:' + x.nombre) === e.target.value);
    s.j.encargadoSubestacion = p ? p.nombre : '';
    s.j.encargadoSubestacionUid = p?.uid || '';
    guardar();
  };
  campo('#mnj-llegada', 'llegada');
  campo('#mnj-salida', 'salida');
  campo('#mnj-otras', 'otrasActividades');
  campo('#mnj-obs', 'observaciones');
  c.querySelectorAll('[data-act]').forEach(ch => ch.onclick = () => {
    const a = ch.dataset.act, l = s.j.actividades || [];
    s.j.actividades = l.includes(a) ? l.filter(x => x !== a) : [...l, a];
    ch.classList.toggle('active');
    const n = s.j.actividades.length, m = document.getElementById('mnj-nacts');
    if (m) m.textContent = `${n} marcada${n === 1 ? '' : 's'}`;
    guardar();
  });
  c.querySelectorAll('[data-foto-btn]').forEach(b => b.onclick = () => {
    if (!s.j.subestacion) {
      toast('Primero elige la subestación', 'warn');
      c.querySelector('#mnj-sub')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    c.querySelector(`[data-foto-input="${b.dataset.fotoBtn}"]`).click();
  });
  c.querySelectorAll('[data-foto-input]').forEach(inp => inp.onchange = async () => {
    const files = [...(inp.files || [])]; inp.value = '';
    if (!files.length || !s.j.subestacion) return;
    guardar(true);   // la jornada tiene que existir antes que sus fotos
    const nota = c.querySelector('#mnj-fotos-nota');
    try {
      await agregarFotos(s.id, files, s.session.uid, (n, t) => { if (nota) nota.textContent = `Preparando foto ${n} de ${t}…`; });
      if (nota) nota.textContent = 'Listo. Las fotos suben solas; sin señal se quedan en el teléfono hasta que vuelva.';
    } catch (err) {
      toast('No se pudo guardar la foto: ' + err.message, 'error', 6000);
    }
  });
  c.querySelector('#mnj-otro-ok').onclick = () => {
    const i = c.querySelector('#mnj-otro'), n = i.value.trim();
    if (!n) return;
    s.tocoPersonal = true;
    if (!(s.j.personal || []).some(p => !p.uid && p.nombre === n)) s.j.personal = [...(s.j.personal || []), { nombre: n, sinUsuario: true }];
    i.value = ''; pintarPersonal(); guardar(true);
  };
  c.querySelector('#mnj-cerrar-jornada').onclick = cerrarJornada;
}

function habilitarFotos() {
  document.querySelectorAll('#mnj-cuerpo .mn-foto-btn').forEach(l => l.classList.remove('off'));
  const n = document.getElementById('mnj-fotos-nota');
  if (n && /Elige/.test(n.textContent)) n.textContent = 'Toma las fotos durante el día. Cada una queda con su hora; sin señal se guardan en el teléfono y suben solas.';
}

// ── Fotos ─────────────────────────────────────────
async function refrescarFotos() {
  const s = st_;
  if (!s) return;
  s.pendientes = await pendientesDe(s.id);
  if (st_ !== s) return;
  const cont = document.getElementById('mnj-fotos');
  if (!cont) return;
  s.urls.forEach(u => URL.revokeObjectURL(u)); s.urls = [];
  const subidas = (s.j.fotos || []).filter(f => !s.pendientes.some(p => p.id === f.id));
  const todas = [
    ...subidas.map(f => ({ ...f, subida: true })),
    ...s.pendientes.map(p => ({ id: p.id, tomadaEn: p.tomadaEn, local: p })),
  ].sort((a, b) => a.tomadaEn - b.tomadaEn);
  document.getElementById('mnj-nfotos').textContent = todas.length ? `${todas.length}` : '';
  marcarListos();
  cont.innerHTML = todas.map(f => {
    let src = '';
    if (f.local) { src = URL.createObjectURL(f.local.mini); s.urls.push(src); }
    return `<div class="mn-foto" data-foto="${esc(f.id)}">
      <img ${src ? `src="${src}"` : ''} alt="" loading="lazy"/>
      <span class="mn-foto-tag">${esc(horaTexto(f.tomadaEn))}</span>
      ${f.local ? `<span class="mn-foto-pend">${svg(ICO.nube, 12)}</span>` : ''}
    </div>`;
  }).join('');
  todas.filter(f => f.subida).forEach(async f => {
    const url = await urlFoto(s.id, f.id, true);
    const img = cont.querySelector(`[data-foto="${CSS.escape(f.id)}"] img`);
    if (img) { if (url) img.src = url; else img.closest('.mn-foto').classList.add('borrada'); }
  });
  cont.querySelectorAll('[data-foto]').forEach(d => d.onclick = () => verFoto(todas.find(x => x.id === d.dataset.foto)));
  const estado = document.getElementById('mnj-fotos-estado');
  const err = ultimoError();
  estado.innerHTML = s.pendientes.length
    ? `${s.pendientes.length} foto${s.pendientes.length !== 1 ? 's' : ''} por subir${navigator.onLine === false ? ' (sin señal: suben solas al volver)' : '…'}${err ? `<br><span style="color:#f87171">${esc(err)}</span>` : ''}`
    : subidas.length ? `Se borran del almacenamiento el ${fechaBorrado(subidas[0]).toLocaleDateString('es-SV')} (la oficina las descarga antes para los reportes).` : '';
}

function verFoto(f) {
  if (!f) return;
  const s = st_;
  document.getElementById('mn-visor')?.remove();
  const v = document.createElement('div');
  v.id = 'mn-visor';
  v.className = 'mn-visor';
  v.innerHTML = `<img alt=""/><div class="mn-visor-bar">
      <span>${esc(horaTexto(f.tomadaEn))}${f.local ? ' · sin subir' : ''}</span>
      ${s.editable ? `<button class="mn-icono" id="mnv-borrar" aria-label="Borrar foto">${svg(ICO.basura, 18)}</button>` : ''}
      <button class="mn-icono" id="mnv-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
    </div>`;
  document.body.appendChild(v);
  const img = v.querySelector('img');
  if (f.local) { const u = URL.createObjectURL(f.local.blob); s.urls.push(u); img.src = u; }
  else urlFoto(s.id, f.id).then(u => { if (u) img.src = u; else img.alt = 'Foto eliminada'; });
  v.querySelector('#mnv-x').onclick = () => v.remove();
  v.onclick = e => { if (e.target === v) v.remove(); };
  const b = v.querySelector('#mnv-borrar');
  if (b) b.onclick = async () => {
    if (!window.confirm('¿Borrar esta foto?')) return;
    try { await borrarFoto(s.id, f.id); v.remove(); toast('Foto borrada', 'ok'); }
    catch (err) { toast('No se pudo borrar: ' + err.message, 'error'); }
  };
}

// Firma en pantalla: abrirPad (js/firma_pad.js)

// Guarda la firma de quien está usando el teléfono (sin await: sin señal se manda al volver)
function guardarFirma(session, jornadaId, creadaPor, imagen) {
  const firma = { jornadaId, uid: session.uid, nombre: session.displayName || '', creadaPor, imagen, firmadoEn: Date.now() };
  db.collection(COL_FIRMAS).doc(idFirma(jornadaId, session.uid)).set(firma)
    .catch(err => toast('No se pudo guardar la firma: ' + (err.code === 'permission-denied' ? 'no estás en el personal de esa jornada' : err.message), 'error', 7000));
  return firma;
}

function firmarYo() {
  const s = st_;
  abrirPad(s.session.displayName || 'Encargado', imagen => {
    guardarYa();   // la jornada (con este personal) tiene que existir antes
    s.firmas[s.session.uid] = guardarFirma(s.session, s.id, s.session.uid, imagen);
    pintarPersonal();
  });
}

/** Desde el teléfono de una persona del personal: ver la jornada y firmarla. */
export function abrirParaFirmar({ session, jornada, yaFirmo, onFirmado }) {
  cerrarHojaJornada();
  const j = jornada;
  hoja(esc(j.subestacion || 'Jornada'), `${esc(fechaLarga(j.fecha))}${j.diaTrabajo ? ' · ' + esc(textoDia(j)) : ''}`);
  const acts = listaActividades(j);
  const cuerpo = document.getElementById('mnj-cuerpo');
  const pintarF = firmado => {
    cuerpo.innerHTML = `
      <div class="ds-card" style="margin-bottom:12px">
        <div class="mn-fila"><span>Registró</span><b>${esc(j.creadaPorNombre)}</b></div>
        ${j.encargadoSubestacion ? `<div class="mn-fila"><span>Encargado/a de subestación</span><b>${esc(j.encargadoSubestacion)}</b></div>` : ''}
        ${j.llegada ? `<div class="mn-fila"><span>Llegada / salida</span><b>${esc(j.llegada)}${j.salida ? ' – ' + esc(j.salida) : ''}</b></div>` : ''}
        <div class="mn-fila"><span>Fotos</span><b>${(j.fotos || []).length}</b></div>
      </div>
      <div class="mn-sec" style="margin-top:6px">Actividades</div>
      ${acts.length ? `<ul class="mn-lista">${acts.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : '<div class="mn-nota">Sin actividades todavía.</div>'}
      ${j.observaciones ? `<div class="mn-sec">Observaciones</div><div class="ds-card" style="white-space:pre-wrap;font-size:13.5px">${esc(j.observaciones)}</div>` : ''}
      ${firmado ? `<div class="mn-firmado">${svg(ICO.check, 18)}<div><b>Ya firmaste esta jornada.</b><div style="font-size:12px;opacity:.8">Si te equivocaste, puedes volver a firmar.</div></div></div>` : ''}
      <button class="btn-primary full" id="mnp-firmar" style="margin-top:18px">${svg(ICO.firma, 16)}<span style="margin-left:6px">${firmado ? 'Volver a firmar' : 'Firmar'}</span></button>
      <div class="mn-nota" style="text-align:center">Con tu firma confirmas que estuviste en esta jornada.</div>`;
    cuerpo.querySelector('#mnp-firmar').onclick = () => abrirPad(session.displayName || '', imagen => {
      guardarFirma(session, j.id, j.creadaPor, imagen);
      toast('Firma guardada', 'ok');
      onFirmado?.();
      pintarF(true);
    });
  };
  pintarF(!!yaFirmo);
}

// ── Trabajo de varios días ────────────────────────
/**
 * Junta la jornada con el trabajo en curso de su subestación (o abre uno
 * nuevo) y le pone su día. Sin señal no hace nada: se intenta de nuevo al
 * cerrar la jornada o al volver a abrir el Inicio.
 */
// Una sola búsqueda por jornada y subestación aunque la pidan a la vez la hoja
// y el Inicio (si no, cada una abría su propio trabajo). Se recuerda el
// resultado; si no se pudo (sin señal), se vuelve a intentar la próxima vez.
const vinculos_ = new Map();
export function vincularTrabajo(session, id, j) {
  const nombre = String(j?.subestacion || '').trim();
  if (!nombre || navigator.onLine === false) return Promise.resolve(null);
  if (j.trabajoId && j.trabajoSub === nombre) return Promise.resolve(null);
  const k = `${id}|${nombre}`;
  if (!vinculos_.has(k)) {
    const p = vincularAhora(session, id, j, nombre);
    vinculos_.set(k, p);
    p.then(r => { if (!r) vinculos_.delete(k); }, () => vinculos_.delete(k));
  }
  return vinculos_.get(k);
}
async function vincularAhora(session, id, j, nombre) {
  const T = db.collection(COL_TRABAJOS), fv = FV();
  if (j.trabajoId && j.trabajoSub && j.trabajoSub !== nombre) {
    // Cambió de subestación: sale del trabajo anterior (y se borra si solo era de esta jornada)
    const viejo = T.doc(j.trabajoId);
    try {
      const v = await viejo.get();
      if (v.exists && (v.data().jornadas || []).every(x => x === id)) await viejo.delete();
      else await viejo.update({ jornadas: fv.arrayRemove(id) });
    } catch (err) { console.warn('[mant trabajo] salir:', err.message); }
  }
  let abierto = null;
  try {
    const snap = await T.where('subestacion', '==', nombre).where('estado', '==', 'en_curso').get();
    abierto = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.inicio <= j.fecha)
      .sort((a, b) => String(b.inicio).localeCompare(String(a.inicio)))[0] || null;
  } catch (err) { console.warn('[mant trabajo] buscar:', err.message); return null; }
  let trabajoId, dia;
  if (abierto) {
    const dias = [...new Set([...(abierto.dias || []), j.fecha])].sort();
    trabajoId = abierto.id; dia = dias.indexOf(j.fecha) + 1;
    T.doc(trabajoId).update({ dias: fv.arrayUnion(j.fecha), jornadas: fv.arrayUnion(id) }).catch(err => console.warn('[mant trabajo]', err.message));
  } else {
    const ref = T.doc();
    trabajoId = ref.id; dia = 1;
    ref.set({
      subestacion: nombre, subestacionId: j.subestacionId || '', estado: 'en_curso', inicio: j.fecha, fin: null,
      dias: [j.fecha], jornadas: [id], creadoPor: session.uid, creadoPorNombre: session.displayName || '',
      creadoEn: firebase.firestore.Timestamp.now(),
    }).catch(err => console.warn('[mant trabajo]', err.message));
  }
  db.collection(COL_JORNADAS).doc(id).update({ trabajoId, diaTrabajo: dia, trabajoSub: nombre }).catch(err => console.warn('[mant trabajo]', err.message));
  return { trabajoId, diaTrabajo: dia, trabajoSub: nombre };
}

function vincular() {
  const s = st_;
  if (!s || s.vinculando || !s.creada) return;
  s.vinculando = true;
  vincularTrabajo(s.session, s.id, s.j).then(r => {
    if (r) { Object.assign(s.j, r); if (st_ === s) pintarTrabajo(); }
  }).finally(() => { s.vinculando = false; });
}

// ── Guardar ───────────────────────────────────────
function campos(j) {
  return {
    subestacionId: j.subestacionId || '', subestacion: j.subestacion || '', encargadoSubestacion: j.encargadoSubestacion || '', encargadoSubestacionUid: j.encargadoSubestacionUid || '',
    llegada: j.llegada || '', salida: j.salida || '',
    actividades: j.actividades || [], otrasActividades: j.otrasActividades || '', observaciones: j.observaciones || '',
    personal: (j.personal || []).map(p => p.uid ? { uid: p.uid, nombre: p.nombre } : { nombre: p.nombre, sinUsuario: true }),
    personalUids: uidsDe(j.personal),
    trabajoEstado: j.trabajoEstado || '',
  };
}
// Cada bloque se marca como listo (número relleno) cuando ya tiene lo suyo
function marcarListos() {
  const s = st_;
  if (!s) return;
  const j = s.j, t = (id, ok) => document.getElementById(id)?.classList.toggle('listo', !!ok);
  t('mnj-b-sub', j.subestacion);
  t('mnj-b-act', (j.actividades || []).length || String(j.otrasActividades || '').trim());
  t('mnj-b-fotos', (j.fotos || []).length || s.pendientes.length);
  t('mnj-b-per', (j.personal || []).length && (j.personal || []).filter(p => p.uid).every(p => s.firmas[p.uid]));
  t('mnj-b-te', j.trabajoEstado);
}

function guardar(inmediato) {
  const s = st_;
  marcarListos();
  if (!s || !s.editable) return;
  clearTimeout(s.tm);
  if (inmediato) guardarYa(); else s.tm = setTimeout(guardarYa, 700);
}
// Sin await: sin señal, Firestore lo deja en el teléfono y lo manda al volver.
function guardarYa() {
  const s = st_;
  if (!s || !s.editable) return null;
  clearTimeout(s.tm);
  if (!s.j.subestacion) return null;   // sin subestación todavía no hay jornada
  const ref = db.collection(COL_JORNADAS).doc(s.id);
  let p;
  if (!s.creada) {
    s.creada = true;
    p = ref.set({
      ...campos(s.j), fecha: s.j.fecha, estado: 'abierta', fotos: [],
      creadaPor: s.session.uid, creadaPorNombre: s.session.displayName || '',
      creadaEn: firebase.firestore.Timestamp.now(),
    });
    escucharJornada();
  } else {
    p = ref.update(campos(s.j));
  }
  p.catch(err => toast('No se pudo guardar la jornada: ' + err.message, 'error', 6000));
  if (s.j.subestacion !== (s.j.trabajoSub || '')) vincular();
  return p;
}

async function cerrarJornada() {
  const s = st_, j = s.j;
  if (!j.subestacion) { toast('Elige la subestación', 'warn'); return; }
  if (!(j.actividades || []).length && !String(j.otrasActividades || '').trim()) { toast('Marca o escribe al menos una actividad', 'warn'); return; }
  if (!j.trabajoEstado) { toast('Indica si el trabajo sigue el próximo día o quedó terminado', 'warn'); document.getElementById('mnj-trabajo-estado')?.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
  // Firmas: tienen que firmar todos los marcados (los que no tienen usuario no firman)
  const irPersonal = () => { guardarYa(); document.getElementById('mnj-b-per')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); };
  if (!(j.personal || []).length) { toast('Marca al personal que vino hoy', 'warn'); irPersonal(); return; }
  const sinFirma = (j.personal || []).filter(p => p.uid && !s.firmas[p.uid]).map(p => p.uid === s.session.uid ? 'tú' : p.nombre);
  if (sinFirma.length) {
    toast(`Falta la firma de: ${sinFirma.join(', ')}. Cada uno firma desde su teléfono; si alguien no vino, desmárcalo.`, 'warn', 8000);
    irPersonal(); return;
  }
  const avisos = [];
  if (!(j.fotos || []).length && !s.pendientes.length) avisos.push('no hay fotos');
  if (avisos.length && !window.confirm(`Antes de cerrar: ${avisos.join('; ')}.\n\n¿Cerrar la jornada de todos modos?`)) return;
  if (!j.salida) j.salida = ahoraHHMM();
  guardarYa();
  s.editable = false;   // ya no se autoguarda (las reglas no dejan cambiar una cerrada)
  // El trabajo (antes de cerrar: cerrada, la jornada ya no acepta el día del trabajo)
  const r = j.trabajoId && j.trabajoSub === j.subestacion ? { trabajoId: j.trabajoId } : await vincularTrabajo(s.session, s.id, j);
  db.collection(COL_JORNADAS).doc(s.id).update({ estado: 'cerrada', salida: j.salida, cerradaEn: firebase.firestore.Timestamp.now() })
    .catch(err => toast('No se pudo cerrar la jornada: ' + err.message, 'error', 6000));
  // Sigue en curso o queda terminado con esta fecha
  if (r?.trabajoId) {
    db.collection(COL_TRABAJOS).doc(r.trabajoId).update(j.trabajoEstado === 'terminado'
      ? { estado: 'terminado', fin: j.fecha, terminadoPor: s.session.displayName || '' }
      : { estado: 'en_curso', fin: null })
      .catch(err => console.warn('[mant trabajo] cerrar:', err.message));
  }
  if (s.pendientes.length) procesar();
  const terminado = j.trabajoEstado === 'terminado' && r?.trabajoId;
  toast((s.pendientes.length ? `Jornada cerrada. Quedan ${s.pendientes.length} fotos por subir: suben solas.` : 'Jornada cerrada')
    + (terminado ? ' Ahora llena el formato de finalización.' : ''), 'ok', 5000);
  cerrarHojaJornada();
  // Trabajo terminado: el formato de finalización de la subestación
  if (terminado) {
    import('./mantenimiento_formato.js').then(m => m.abrirFormato({ session: s.session, cfg: s.cfg, trabajo: { id: r.trabajoId, subestacion: j.subestacion } }))
      .catch(err => console.warn('[mant] formato:', err.message));
  }
}

