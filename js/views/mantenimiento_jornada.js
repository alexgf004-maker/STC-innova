/**
 * js/views/mantenimiento_jornada.js
 * Hoja de la jornada de Mantenimiento no eléctrico (la llena el encargado de
 * la cuadrilla). Es el "Resumen al final de la jornada" de papel:
 *   subestación y su encargado, fecha, llegada y salida, actividades (lista
 *   para marcar + otras escritas), fotos (antes / durante / después),
 *   observaciones y el personal presente, cada uno con su firma en pantalla.
 *
 * Se guarda sola mientras se llena (sin señal queda en el teléfono y Firestore
 * la manda al volver). La jornada se crea al elegir la subestación; las fotos
 * van por la cola de mantenimiento_fotos.js. "Cerrar jornada" la deja como
 * cerrada (solo lectura para el técnico; la oficina puede reabrirla).
 *
 * Exporta: abrirJornada({ session, cfg, id, datos }), cerrarHojaJornada()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { COL_JORNADAS, COL_FIRMAS, MOMENTOS, claveDia, fechaLarga } from '../mantenimiento_comun.js';
import { agregarFotos, pendientesDe, urlFoto, borrarFoto, alCambiar, ultimoError, fechaBorrado, procesar } from '../mantenimiento_fotos.js';

const ID = 'mn-hoja-jornada';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  camara: '<path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>',
  firma:  '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
  nube:   '<polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3"/>',
  basura: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>',
};
const ahoraHHMM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

let st_ = null;   // estado de la hoja abierta

export function cerrarHojaJornada() {
  if (!st_) return;
  guardarYa();
  st_.offs.forEach(f => { try { f(); } catch {} });
  st_.urls.forEach(u => URL.revokeObjectURL(u));
  document.getElementById(ID)?.remove();
  document.getElementById('mn-firma')?.remove();
  document.getElementById('mn-visor')?.remove();
  st_ = null;
}

/**
 * Abre la jornada. Sin `id` es una nueva (se crea al elegir subestación).
 * `datos`: la jornada tal como está (de la lista), para pintar sin esperar.
 */
export function abrirJornada({ session, cfg, id = null, datos = null }) {
  cerrarHojaJornada();
  const j = datos ? JSON.parse(JSON.stringify({ ...datos, creadaEn: null, cerradaEn: null })) : {
    fecha: claveDia(), subestacionId: '', subestacion: '', encargadoSubestacion: '',
    llegada: ahoraHHMM(), salida: '', actividades: [], otrasActividades: '', observaciones: '',
    personal: [], fotos: [], estado: 'abierta',
  };
  st_ = {
    session, cfg, j, id: id || db.collection(COL_JORNADAS).doc().id, creada: !!id,
    editable: (j.estado || 'abierta') === 'abierta', firmas: {}, pendientes: [], urls: [], offs: [], tm: null,
  };
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0">
          <div>Resumen de la jornada</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${esc(fechaLarga(j.fecha))}</div>
        </div>
        <span id="mnj-estado"></span>
        <button id="mnj-x" class="mn-icono" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body" id="mnj-cuerpo"></div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarHojaJornada(); });
  el.querySelector('#mnj-x').onclick = () => cerrarHojaJornada();

  pintar();
  if (st_.creada) escucharJornada();
  st_.offs.push(alCambiar(() => refrescarFotos()));
  refrescarFotos();
}

// La jornada en vivo: solo se toman las fotos y el estado (lo que cambia fuera
// del formulario: la cola de fotos y la oficina al reabrir); lo que la persona
// está escribiendo no se pisa.
function escucharJornada() {
  const s = st_;
  if (s.offJ) return;
  s.offJ = db.collection(COL_JORNADAS).doc(s.id).onSnapshot(snap => {
    if (st_ !== s || !snap.exists) return;
    const d = snap.data();
    s.j.fotos = d.fotos || [];
    if ((d.estado || 'abierta') !== s.j.estado) { s.j.estado = d.estado; s.editable = d.estado === 'abierta'; pintar(); }
    refrescarFotos();
  }, err => console.warn('[mant jornada]', err.message));
  s.offs.push(s.offJ);
  db.collection(COL_FIRMAS).doc(s.id).get().then(f => {
    if (st_ !== s || !f.exists) return;
    s.firmas = f.data().firmas || {};
    pintarPersonal();
  }).catch(() => {});
}

// ── Pintar ────────────────────────────────────────
function pintar() {
  const s = st_, j = s.j, ed = s.editable;
  const dis = ed ? '' : 'disabled';
  const est = document.getElementById('mnj-estado');
  est.innerHTML = j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : '<span class="estado-badge info">Abierta</span>';
  const subs = s.cfg.subestaciones;
  const enLista = subs.some(x => x.id === j.subestacionId);
  const otra = !!j.subestacion && !enLista;
  document.getElementById('mnj-cuerpo').innerHTML = `
    <datalist id="mnj-personal">${s.cfg.personal.map(p => `<option value="${esc(p)}">`).join('')}</datalist>

    <div class="form-field">
      <div class="form-label">Subestación</div>
      <select class="form-input" id="mnj-sub" ${dis}>
        <option value="">Elige la subestación…</option>
        ${subs.map(x => `<option value="${esc(x.id)}" ${x.id === j.subestacionId ? 'selected' : ''}>${esc(x.nombre)}</option>`).join('')}
        <option value="__otra" ${otra ? 'selected' : ''}>Otra (escribirla)</option>
      </select>
      <input class="form-input" id="mnj-sub-otra" placeholder="Nombre de la subestación" value="${otra ? esc(j.subestacion) : ''}" style="margin-top:8px;${otra ? '' : 'display:none'}" ${dis}/>
      ${!subs.length ? '<div class="mn-nota">La oficina todavía no ha cargado la lista de subestaciones: escríbela con "Otra".</div>' : ''}
    </div>
    <div class="form-field">
      <div class="form-label">Encargado/a de la subestación</div>
      <input class="form-input" id="mnj-enc" list="mnj-personal" value="${esc(j.encargadoSubestacion)}" placeholder="Nombre" ${dis}/>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
      <div class="form-field">
        <div class="form-label">Llegada</div>
        <input class="form-input" type="time" id="mnj-llegada" value="${esc(j.llegada)}" ${dis}/>
      </div>
      <div class="form-field">
        <div class="form-label">Salida</div>
        <input class="form-input" type="time" id="mnj-salida" value="${esc(j.salida)}" ${dis}/>
      </div>
    </div>

    <div class="mn-sec">Actividades</div>
    <div class="select-row flex-wrap" id="mnj-acts">
      ${[...new Set([...s.cfg.actividades, ...(j.actividades || [])])].map(a => `<div class="select-chip ${(j.actividades || []).includes(a) ? 'active' : ''}" data-act="${esc(a)}">${esc(a)}</div>`).join('')}
    </div>
    <textarea class="form-input" id="mnj-otras" rows="2" placeholder="Otras actividades (una por línea)" style="margin-top:10px;resize:vertical" ${dis}>${esc(j.otrasActividades)}</textarea>

    <div class="mn-sec" style="display:flex;align-items:center">Fotos <span id="mnj-nfotos" style="margin-left:8px;font-size:12px;font-weight:500;color:var(--text-3)"></span></div>
    ${ed ? `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px">
      ${MOMENTOS.map(m => `<label class="mn-foto-btn ${j.subestacion ? '' : 'off'}" data-momento="${m.k}">${svg(ICO.camara, 18)}<span>${m.txt}</span>
        <input type="file" accept="image/*" capture="environment" multiple data-momento="${m.k}" style="display:none" ${j.subestacion ? '' : 'disabled'}/></label>`).join('')}
    </div>
    <div class="mn-nota" id="mnj-fotos-nota">${j.subestacion ? 'Toca Antes, Durante o Después para tomar fotos. Sin señal se guardan en el teléfono y suben solas.' : 'Elige la subestación para poder tomar fotos.'}</div>` : ''}
    <div id="mnj-fotos" class="mn-fotos"></div>
    <div id="mnj-fotos-estado" class="mn-nota"></div>

    <div class="mn-sec">Observaciones</div>
    <textarea class="form-input" id="mnj-obs" rows="3" placeholder="Ej: Se trabajó con normalidad según indicaciones" style="resize:vertical" ${dis}>${esc(j.observaciones)}</textarea>

    <div class="mn-sec">Personal y firmas</div>
    <div id="mnj-personal-lista"></div>
    ${ed ? `<div style="display:flex;gap:8px;margin-top:8px">
      <input class="form-input" id="mnj-otro" list="mnj-personal" placeholder="Agregar a otra persona" style="flex:1"/>
      <button class="btn-action mn" id="mnj-otro-ok" style="width:auto;flex-shrink:0;padding:0 16px">Agregar</button>
    </div>` : ''}

    ${ed ? `<button class="btn-primary full" id="mnj-cerrar-jornada" style="margin-top:22px">${svg(ICO.check, 16)}<span style="margin-left:6px">Cerrar jornada</span></button>
      <div class="mn-nota" style="text-align:center">Se guarda sola mientras la llenas. Ciérrala al terminar el día.</div>`
      : `<div class="mn-nota" style="text-align:center;margin-top:16px">${j.estado === 'cerrada' ? 'Jornada cerrada. Si hay que corregir algo, pide a la oficina que la reabra.' : ''}</div>`}
  `;
  pintarPersonal();
  ligar();
}

function pintarPersonal() {
  const s = st_;
  if (!s) return;
  const cont = document.getElementById('mnj-personal-lista');
  if (!cont) return;
  const presentes = new Map((s.j.personal || []).map(p => [p.nombre, p]));
  const nombres = [...new Set([...s.cfg.personal, ...presentes.keys()])];
  if (!nombres.length) { cont.innerHTML = '<div class="mn-nota">Agrega a las personas de la cuadrilla abajo (la oficina puede dejar la lista lista en Ajustes).</div>'; return; }
  cont.innerHTML = nombres.map(n => {
    const p = presentes.get(n), firma = s.firmas[n];
    if (!p && !s.editable) return '';
    return `<div class="mn-persona ${p ? 'on' : ''}">
      <button class="mn-check" data-presente="${esc(n)}" ${s.editable ? '' : 'disabled'} aria-label="Presente">${p ? svg(ICO.check, 14) : ''}</button>
      <div style="flex:1;min-width:0">
        <div style="font-size:14px;font-weight:600;color:${p ? '#fff' : 'var(--text-3)'}">${esc(n)}</div>
        <div style="font-size:11px;color:var(--text-4)">${p ? (p.firmado ? 'Firmó' : 'Falta su firma') : 'No vino hoy'}</div>
      </div>
      ${p ? (firma ? `<img class="mn-firma-mini" src="${firma}" alt="Firma" data-firmar="${esc(n)}"/>`
        : s.editable ? `<button class="btn-action mn" data-firmar="${esc(n)}" style="width:auto;flex-shrink:0;padding:0 12px;height:34px">${svg(ICO.firma, 14)}<span style="margin-left:5px">Firmar</span></button>` : '') : ''}
    </div>`;
  }).join('');
  cont.querySelectorAll('[data-presente]').forEach(b => b.onclick = () => {
    const n = b.dataset.presente;
    const lista = s.j.personal || [];
    s.j.personal = lista.some(p => p.nombre === n) ? lista.filter(p => p.nombre !== n) : [...lista, { nombre: n, firmado: false }];
    pintarPersonal(); guardar();
  });
  cont.querySelectorAll('[data-firmar]').forEach(b => b.onclick = () => { if (s.editable) abrirFirma(b.dataset.firmar); });
}

function ligar() {
  const s = st_, c = document.getElementById('mnj-cuerpo');
  if (!s.editable) return;
  const sub = c.querySelector('#mnj-sub'), otra = c.querySelector('#mnj-sub-otra');
  sub.onchange = () => {
    otra.style.display = sub.value === '__otra' ? '' : 'none';
    const x = s.cfg.subestaciones.find(y => y.id === sub.value);
    s.j.subestacionId = x ? x.id : '';
    s.j.subestacion = x ? x.nombre : otra.value.trim();
    if (x && x.encargado && !s.j.encargadoSubestacion) { s.j.encargadoSubestacion = x.encargado; c.querySelector('#mnj-enc').value = x.encargado; }
    if (sub.value === '__otra') otra.focus();
    guardar(true);
    if (s.j.subestacion) habilitarFotos();
  };
  otra.oninput = () => { s.j.subestacionId = ''; s.j.subestacion = otra.value.trim(); guardar(); if (s.j.subestacion) habilitarFotos(); };
  const campo = (sel, k) => { const e = c.querySelector(sel); e.oninput = () => { s.j[k] = e.value; guardar(); }; };
  campo('#mnj-enc', 'encargadoSubestacion');
  campo('#mnj-llegada', 'llegada');
  campo('#mnj-salida', 'salida');
  campo('#mnj-otras', 'otrasActividades');
  campo('#mnj-obs', 'observaciones');
  c.querySelectorAll('[data-act]').forEach(ch => ch.onclick = () => {
    const a = ch.dataset.act, l = s.j.actividades || [];
    s.j.actividades = l.includes(a) ? l.filter(x => x !== a) : [...l, a];
    ch.classList.toggle('active');
    guardar();
  });
  c.querySelectorAll('input[type=file][data-momento]').forEach(inp => inp.onchange = async () => {
    const files = [...inp.files]; inp.value = '';
    if (!files.length || !s.j.subestacion) return;
    guardar(true);   // la jornada tiene que existir antes que sus fotos
    const nota = c.querySelector('#mnj-fotos-nota');
    try {
      await agregarFotos(s.id, files, inp.dataset.momento, s.session.uid, (n, t) => { if (nota) nota.textContent = `Preparando fotos ${n} de ${t}…`; });
      if (nota) nota.textContent = 'Listo. Las fotos suben solas; sin señal se quedan en el teléfono hasta que vuelva.';
    } catch (err) {
      toast('No se pudo guardar la foto: ' + err.message, 'error', 6000);
    }
  });
  c.querySelector('#mnj-otro-ok').onclick = () => {
    const i = c.querySelector('#mnj-otro'), n = i.value.trim();
    if (!n) return;
    if (!(s.j.personal || []).some(p => p.nombre === n)) s.j.personal = [...(s.j.personal || []), { nombre: n, firmado: false }];
    i.value = ''; pintarPersonal(); guardar();
  };
  c.querySelector('#mnj-cerrar-jornada').onclick = cerrarJornada;
}

function habilitarFotos() {
  document.querySelectorAll('#mnj-cuerpo .mn-foto-btn').forEach(l => { l.classList.remove('off'); l.querySelector('input').disabled = false; });
  const n = document.getElementById('mnj-fotos-nota');
  if (n && /Elige/.test(n.textContent)) n.textContent = 'Toca Antes, Durante o Después para tomar fotos. Sin señal se guardan en el teléfono y suben solas.';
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
  const orden = m => MOMENTOS.findIndex(x => x.k === m);
  const todas = [
    ...subidas.map(f => ({ ...f, subida: true })),
    ...s.pendientes.map(p => ({ id: p.id, momento: p.momento, tomadaEn: p.tomadaEn, local: p })),
  ].sort((a, b) => orden(a.momento) - orden(b.momento) || a.tomadaEn - b.tomadaEn);
  document.getElementById('mnj-nfotos').textContent = todas.length ? `${todas.length}` : '';
  cont.innerHTML = todas.map(f => {
    let src = '';
    if (f.local) { src = URL.createObjectURL(f.local.mini); s.urls.push(src); }
    return `<div class="mn-foto" data-foto="${esc(f.id)}">
      <img ${src ? `src="${src}"` : ''} alt="" loading="lazy"/>
      <span class="mn-foto-tag">${esc(MOMENTOS.find(m => m.k === f.momento)?.txt || '')}</span>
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
      <span>${esc(MOMENTOS.find(m => m.k === f.momento)?.txt || '')}${f.local ? ' · sin subir' : ''}</span>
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

// ── Firma en pantalla ─────────────────────────────
function abrirFirma(nombre) {
  const s = st_;
  document.getElementById('mn-firma')?.remove();
  const el = document.createElement('div');
  el.id = 'mn-firma';
  el.className = 'mn-firma-fondo';
  el.innerHTML = `<div class="mn-firma-caja">
      <div style="font-size:15px;font-weight:700">Firma de ${esc(nombre)}</div>
      <div style="font-size:12px;color:var(--text-3);margin:2px 0 10px">Firma con el dedo dentro del recuadro</div>
      <canvas class="mn-firma-lienzo"></canvas>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn-action mn" id="mnf-limpiar" style="flex:1">Limpiar</button>
        <button class="btn-action outline" id="mnf-cancelar" style="flex:1">Cancelar</button>
        <button class="btn-primary" id="mnf-ok" style="flex:1.3;justify-content:center">Guardar firma</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const cv = el.querySelector('canvas');
  const dpr = window.devicePixelRatio || 1;
  const r = cv.getBoundingClientRect();
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
  let trazando = false, trazos = 0, ult = null;
  const punto = e => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); trazando = true; ult = punto(e); ctx.beginPath(); ctx.arc(ult.x, ult.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#111827'; ctx.fill(); trazos++; });
  cv.addEventListener('pointermove', e => {
    if (!trazando) return;
    e.preventDefault();
    const p = punto(e);
    ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    ult = p;
  });
  const fin = () => { trazando = false; };
  cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
  el.querySelector('#mnf-limpiar').onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); trazos = 0; };
  el.querySelector('#mnf-cancelar').onclick = () => el.remove();
  el.querySelector('#mnf-ok').onclick = async () => {
    if (!trazos) { toast('Falta la firma', 'warn'); return; }
    // Imagen pequeña (420 px de ancho, fondo blanco como el papel): ~5-10 KB
    const k = Math.min(1, 420 / cv.width);
    const out = document.createElement('canvas');
    out.width = Math.round(cv.width * k); out.height = Math.round(cv.height * k);
    const o = out.getContext('2d');
    o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height);
    o.drawImage(cv, 0, 0, out.width, out.height);
    const dataUrl = out.toDataURL('image/png');
    s.firmas[nombre] = dataUrl;
    s.j.personal = (s.j.personal || []).map(p => p.nombre === nombre ? { ...p, firmado: true, firmadoEn: Date.now() } : p);
    el.remove();
    pintarPersonal();
    guardar(true);
    db.collection(COL_FIRMAS).doc(s.id).set({ creadaPor: s.session.uid, firmas: { [nombre]: dataUrl } }, { merge: true })
      .catch(err => toast('No se pudo guardar la firma: ' + err.message, 'error', 6000));
  };
}

// ── Guardar ───────────────────────────────────────
function campos(j) {
  return {
    subestacionId: j.subestacionId || '', subestacion: j.subestacion || '', encargadoSubestacion: j.encargadoSubestacion || '',
    llegada: j.llegada || '', salida: j.salida || '',
    actividades: j.actividades || [], otrasActividades: j.otrasActividades || '', observaciones: j.observaciones || '',
    personal: (j.personal || []).map(p => ({ nombre: p.nombre, firmado: !!p.firmado, ...(p.firmadoEn ? { firmadoEn: p.firmadoEn } : {}) })),
  };
}
function guardar(inmediato) {
  const s = st_;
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
  return p;
}

async function cerrarJornada() {
  const s = st_, j = s.j;
  if (!j.subestacion) { toast('Elige la subestación', 'warn'); return; }
  if (!(j.actividades || []).length && !String(j.otrasActividades || '').trim()) { toast('Marca o escribe al menos una actividad', 'warn'); return; }
  const faltan = [];
  const sinFirma = (j.personal || []).filter(p => !p.firmado).map(p => p.nombre);
  if (!(j.personal || []).length) faltan.push('no marcaste a nadie del personal');
  else if (sinFirma.length) faltan.push(`falta la firma de ${sinFirma.join(', ')}`);
  if (!(j.fotos || []).length && !s.pendientes.length) faltan.push('no hay fotos');
  if (faltan.length && !window.confirm(`Antes de cerrar: ${faltan.join('; ')}.\n\n¿Cerrar la jornada de todos modos?`)) return;
  if (!j.salida) j.salida = ahoraHHMM();
  guardarYa();
  s.editable = false;   // ya no se autoguarda (las reglas no dejan cambiar una cerrada)
  try {
    db.collection(COL_JORNADAS).doc(s.id).update({ estado: 'cerrada', salida: j.salida, cerradaEn: firebase.firestore.Timestamp.now() })
      .catch(err => toast('No se pudo cerrar la jornada: ' + err.message, 'error', 6000));
    if (s.pendientes.length) procesar();
    toast(s.pendientes.length ? `Jornada cerrada. Quedan ${s.pendientes.length} fotos por subir: suben solas.` : 'Jornada cerrada', 'ok', 5000);
    cerrarHojaJornada();
  } catch (err) {
    toast('No se pudo cerrar la jornada: ' + err.message, 'error');
  }
}
