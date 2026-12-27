/**
 * js/views/mantenimiento.js
 * Área Mantenimiento no eléctrico (ver mantenimiento_comun.js).
 * Exporta: init(container, session), cleanup(), initHomeTecnico(container, session)
 *
 *   técnico (encargado de cuadrilla) -> su jornada de hoy y su historial; quien
 *                                       está en el personal de una jornada ajena
 *                                       ve ahí sus firmas pendientes
 *   admin / asistente                -> jornadas, fotos, Excel y ajustes (mantenimiento_oficina.js)
 */
import { db } from '../firebase.js';
import { escapeHtml } from '../ui.js';
import { COL_JORNADAS, COL_FIRMAS, COL_REVISIONES, COL_TRABAJOS, puedeIniciarJornada, suscribirConfig, claveDia, fechaTexto, listaActividades, textoDia, horaTexto, fallasRevision, faltanFirmas } from '../mantenimiento_comun.js';
import { iniciarCola, alCambiar, cuantasPendientes, ultimoError } from '../mantenimiento_fotos.js';
import { abrirJornada, abrirParaFirmar, vincularTrabajo, cerrarHojaJornada } from './mantenimiento_jornada.js';
import { abrirRevision, verRevision, cerrarHojaRevision } from './mantenimiento_revision.js';
import { leerFlota, vehiculosDe } from '../flota.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  mas:   '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  chev:  '<polyline points="9 18 15 12 9 6"/>',
  nube:  '<polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0018 9h-1.26A8 8 0 103 16.3"/>',
  camion: '<path d="M4 17H2v-5h9V7h5.5l3.5 5h1a1 1 0 011 1v4h-1"/><path d="M8.5 17h7"/><path d="M13 7v5h7"/><circle cx="6.2" cy="17.5" r="2.2"/><circle cx="17.8" cy="17.5" r="2.2"/>',
  firma: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 013 3L7 19l-4 1 1-4L16.5 3.5z"/>',
  doc:   '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  camara:'<path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>',
};

let offs_ = [], oficina_ = null;
const vinculadas_ = new Set();   // jornadas a las que ya se les buscó su trabajo en esta sesión
const DIAS_FIRMA = 15;           // las firmas pendientes se muestran hasta 15 días
const DIAS_FORMATO = 60;   // formatos de finalización pendientes: de los trabajos terminados en estos días

export function cleanup() {
  offs_.forEach(f => { try { f(); } catch {} });
  offs_ = [];
  cerrarHojaJornada();
  cerrarHojaRevision();
  if (oficina_?.cleanup) { try { oficina_.cleanup(); } catch {} }
}

export async function init(container, session) {
  cleanup();
  if (session.role === 'admin' || session.role === 'asistente') {
    oficina_ = await import('./mantenimiento_oficina.js');
    if (!container.isConnected) return;
    oficina_.init(container, session);
    return;
  }
  renderTecnico(container, session, false);
}

/** Inicio del técnico de Mantenimiento (lo llama home.js). Devuelve su limpieza. */
export function initHomeTecnico(container, session) {
  cleanup();
  renderTecnico(container, session, true);
  return cleanup;
}

function renderTecnico(container, session, esInicio) {
  const hoy = claveDia();
  let jornadas = null, cfg = null, ajenas = [], firmadas = new Set(), revisiones = null, terminados = [];
  iniciarCola();

  container.innerHTML = `
    <div class="ds-view anim-up">
      <div id="mnt-formatos"></div>
      <div id="mnt-firmas"></div>
      <div id="mnt-revision"></div>
      <div class="ds-pcard mn" style="margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:16px">
          <div>
            <div style="font-size:18px;font-weight:700;color:#fff;line-height:1.1">${esc(session.displayName)}</div>
            <div style="font-size:13px;color:rgba(255,255,255,.78);margin-top:3px">Mantenimiento no eléctrico</div>
          </div>
          <div class="ds-pcard-badge">${new Date().toLocaleDateString('es-SV', { day: 'numeric', month: 'short' })}</div>
        </div>
        <div class="ds-pcard-lbl" style="margin-bottom:4px">Jornada de hoy</div>
        <div id="mnt-hoy" style="font-size:24px;font-weight:500;letter-spacing:-.01em;line-height:1.15;color:#fff">Cargando…</div>
        <div id="mnt-hoy-sub" style="font-size:12px;color:rgba(255,255,255,.78);margin-top:6px"></div>
        <div style="height:1px;background:rgba(255,255,255,.16);margin:16px 0 14px"></div>
        <button class="mn-btn-blanco" id="mnt-accion" disabled>Cargando…</button>
      </div>
      <div id="mnt-cola"></div>
      <div class="ds-sec" style="display:flex;align-items:center">${esInicio ? 'Tus últimas jornadas' : 'Tus jornadas'}
        <span id="mnt-n" style="margin-left:auto;font-size:12px;font-weight:500;color:var(--text-3)"></span></div>
      <div id="mnt-lista" class="flex-col gap-8"><div class="ds-lbl" style="text-align:center;padding:16px">Cargando…</div></div>
    </div>`;

  const pintar = () => {
    if (!jornadas || !cfg || !container.isConnected) return;
    const abierta = jornadas.find(j => j.estado !== 'cerrada' && j.fecha === hoy) || jornadas.find(j => j.estado !== 'cerrada');
    const deHoy = jornadas.filter(j => j.fecha === hoy);
    const conOtro = ajenas.find(j => j.fecha === hoy);   // hoy viene en la jornada de otro encargado
    const titulo = container.querySelector('#mnt-hoy'), sub = container.querySelector('#mnt-hoy-sub'), btn = container.querySelector('#mnt-accion');
    if (abierta) {
      titulo.textContent = abierta.subestacion || 'Sin subestación';
      sub.textContent = [textoDia(abierta) && `${textoDia(abierta)} del trabajo`, abierta.fecha !== hoy ? `Abierta desde el ${fechaTexto(abierta.fecha)}` : '', abierta.llegada ? `Llegada ${abierta.llegada}` : '',
        `${(abierta.fotos || []).length} foto${(abierta.fotos || []).length !== 1 ? 's' : ''}`, `${listaActividades(abierta).length} actividad${listaActividades(abierta).length !== 1 ? 'es' : ''}`].filter(Boolean).join(' · ');
      btn.textContent = 'Continuar la jornada';
      btn.onclick = () => abrirJornada({ session, cfg, id: abierta.id, datos: abierta });
    } else if (conOtro && !deHoy.length) {
      titulo.textContent = conOtro.subestacion || 'Jornada de hoy';
      sub.textContent = `La registra ${conOtro.creadaPorNombre || 'otro encargado'}${textoDia(conOtro) ? ' · ' + textoDia(conOtro) + ' del trabajo' : ''}. ${firmadas.has(conOtro.id) ? 'Ya firmaste.' : 'Te falta firmar.'}`;
      btn.textContent = firmadas.has(conOtro.id) ? 'Ver la jornada' : 'Firmar la jornada';
      btn.onclick = () => abrirParaFirmar({ session, jornada: conOtro, yaFirmo: firmadas.has(conOtro.id) });
    } else {
      titulo.textContent = deHoy.length ? `${deHoy.length} jornada${deHoy.length !== 1 ? 's' : ''} cerrada${deHoy.length !== 1 ? 's' : ''} hoy` : 'Sin iniciar';
      sub.textContent = deHoy.length ? deHoy.map(j => j.subestacion).join(' · ') : 'Al llegar a la subestación, inicia la jornada.';
      // Sin la revisión del vehículo de hoy, o mientras falte una firma en la
      // revisión de mi vehículo, no se inicia la jornada
      // (si el admin desactivó la revisión, no se pide nada)
      const revOn = cfg.revisionActiva !== false;
      const sinRevision = revOn && revisiones !== null && !revisiones.length;
      const sinFirmas = revOn && (revisiones || []).find(r => (r.personalUids || []).includes(session.uid) && faltanFirmas(r).length);
      if (sinFirmas) {
        const faltan = faltanFirmas(sinFirmas), yoFalto = faltan.some(p => p.uid === session.uid);
        btn.textContent = yoFalto ? 'Firma la revisión del vehículo' : 'Ver quién falta de firmar';
        btn.onclick = () => verRevision(sinFirmas, { session, onCambio: actualizarRevision });
        sub.textContent = yoFalto ? `Revisa el vehículo ${sinFirmas.vehiculo} y fírmalo. Sin todas las firmas no se puede iniciar la jornada.`
          : `Falta la firma de ${faltan.map(p => p.nombre).join(', ')} (vehículo ${sinFirmas.vehiculo}), desde su teléfono.`;
      } else if (!puedeIniciarJornada(cfg, session.uid)) {
        // La oficina nombró a otro encargado de la cuadrilla: él inicia la jornada y aquí se firma
        btn.textContent = sinRevision ? 'Revisar el vehículo' : 'Solo el encargado inicia la jornada';
        btn.onclick = sinRevision ? revisar : null;
        btn.disabled = !sinRevision;
        sub.textContent = `La jornada la inicia ${cfg.encargado.nombre || 'el encargado'}, encargado/a de la cuadrilla. Cuando te marque, aquí te aparece para firmar.`;
      } else {
        btn.textContent = sinRevision ? 'Primero revisa el vehículo' : deHoy.length ? 'Iniciar otra jornada' : 'Iniciar jornada';
        btn.onclick = () => sinRevision ? revisar() : abrirJornada({ session, cfg });
        if (sinRevision) sub.textContent = 'Antes de salir, haz la revisión del vehículo. Sin ella no se puede iniciar la jornada.';
      }
    }
    if (!btn.onclick) btn.disabled = true;   // no es el encargado (sin nada que hacer)
    else btn.disabled = !abierta && !(conOtro && !deHoy.length) && cfg.revisionActiva !== false && revisiones === null;   // esperando saber si ya hay revisión
    const lista = esInicio ? jornadas.slice(0, 5) : jornadas;
    container.querySelector('#mnt-n').textContent = jornadas.length ? String(jornadas.length) : '';
    const cont = container.querySelector('#mnt-lista');
    cont.innerHTML = lista.length ? lista.map(tarjeta).join('')
      + (esInicio && jornadas.length > 5 ? `<button class="btn-action mn" style="justify-content:center" onclick="window.__router.navigateTo('mantenimiento')">Ver todas</button>` : '')
      : '<div class="dev-module"><div class="dev-title">Todavía no hay jornadas</div><p>Cuando inicies una, aparecerá aquí.</p></div>';
    cont.querySelectorAll('[data-j]').forEach(el => el.onclick = () => {
      const j = jornadas.find(x => x.id === el.dataset.j);
      if (j) abrirJornada({ session, cfg, id: j.id, datos: j });
    });
    pintarFirmas();
    pintarFormatos();
    pintarRevision();
    // Jornadas que quedaron sin su trabajo (se abrieron sin señal): se buscan ahora
    jornadas.filter(j => j.subestacion && !j.trabajoId && j.estado !== 'cerrada' && !vinculadas_.has(j.id)).slice(0, 3).forEach(j => {
      vinculadas_.add(j.id);
      vincularTrabajo(session, j.id, j).catch(() => vinculadas_.delete(j.id));
    });
  };

  // Revisión del vehículo de hoy (obligatoria antes de iniciar la jornada)
  const actualizarRevision = r => {
    revisiones = (revisiones || []).some(x => x.id === r.id) ? revisiones.map(x => (x.id === r.id ? r : x)) : [...(revisiones || []), r];
    pintar();
  };
  // Los vehículos salen de la lista única de la empresa (js/flota.js)
  const revisar = () => leerFlota().then(flota => abrirRevision({ session, cfg: { ...cfg, vehiculos: vehiculosDe(flota) }, revisionesHoy: revisiones || [], onGuardada: actualizarRevision }));
  const pintarRevision = () => {
    const el = container.querySelector('#mnt-revision');
    if (!el) return;
    if (cfg && cfg.revisionActiva === false) { el.innerHTML = ''; return; }   // desactivada por el admin
    if (revisiones === null) return;
    if (!revisiones.length) {
      el.innerHTML = `<div class="mn-revision-card pend" id="mnt-rev-ir">
        <span style="color:#fbbf24">${svg(ICO.camion, 22)}</span>
        <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:var(--text)">Revisión del vehículo pendiente</div>
          <div style="font-size:12px;color:var(--text-3)">Antes de salir. Sin ella no se puede iniciar la jornada.</div></div>
        <span class="estado-badge warn">Revisar</span></div>`;
      el.querySelector('#mnt-rev-ir').onclick = revisar;
      return;
    }
    el.innerHTML = revisiones.map(r => {
      const f = fallasRevision(r).length, faltan = faltanFirmas(r), yoFalto = faltan.some(p => p.uid === session.uid);
      return `<div class="mn-revision-card ${faltan.length ? 'pend' : 'ok'}" data-rev="${esc(r.id)}" style="margin-bottom:8px">
        <span style="color:${faltan.length ? '#fbbf24' : '#86efac'}">${svg(ICO.camion, 22)}</span>
        <div style="flex:1;min-width:0"><div style="font-size:14px;font-weight:700;color:var(--text)">Vehículo ${esc(r.vehiculo)} revisado</div>
          <div style="font-size:12px;color:var(--text-3)">${esc(r.revisadoPorNombre)} · ${esc(horaTexto(r.revisadaEn))}${f ? ` · <span style="color:#fca5a5">${f} en "No"</span>` : ''}${faltan.length && !yoFalto ? ` · falta: ${faltan.map(p => esc(p.nombre)).join(', ')}` : ''}</div></div>
        <span class="estado-badge ${faltan.length ? 'warn' : 'ok'}">${yoFalto ? 'Firmar' : faltan.length ? 'Faltan firmas' : 'Ver'}</span>
      </div>`;
    }).join('') + `<button class="btn-action outline" id="mnt-rev-otro" style="height:36px;font-size:12px;margin-bottom:16px">Revisar otro vehículo</button>`;
    el.querySelectorAll('[data-rev]').forEach(c => c.onclick = () => { const r = revisiones.find(x => x.id === c.dataset.rev); if (r) verRevision(r, { session, onCambio: actualizarRevision }); });
    el.querySelector('#mnt-rev-otro').onclick = revisar;
  };
  offs_.push(db.collection(COL_REVISIONES).where('fecha', '==', hoy).onSnapshot(snap => {
    revisiones = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (a.revisadaEn || 0) - (b.revisadaEn || 0));
    pintar();
  }, err => {
    console.warn('[mantenimiento] revisiones:', err.message);
    revisiones = [];   // sin permiso o sin datos: se pide la revisión (al guardarla se ve el error)
    pintar();
  }));

  // Formatos de finalización pendientes: trabajos terminados sin formato (los llena el
  // encargado de la cuadrilla; sin encargado nombrado, quien abrió el trabajo)
  const pintarFormatos = () => {
    const el = container.querySelector('#mnt-formatos');
    if (!el || !cfg) return;
    const desde = claveDia(new Date(Date.now() - DIAS_FORMATO * 86400000));
    const pend = terminados.filter(t => !t.formato && (t.fin || t.inicio || '') >= desde
      && (cfg.encargado ? cfg.encargado.uid === session.uid : t.creadoPor === session.uid));
    el.innerHTML = pend.length ? `<div class="ds-sec" style="margin-top:0">Formato de finalización</div>` + pend.map(t => `
      <div class="mn-pend-firma" data-formato="${esc(t.id)}">
        <span style="color:#fbbf24">${svg(ICO.doc, 20)}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(t.subestacion || 'Subestación')}</div>
          <div style="font-size:12px;color:var(--text-3)">Trabajo terminado${t.fin ? ' el ' + esc(fechaTexto(t.fin)) : ''}. Falta el formato.</div>
        </div>
        <span class="estado-badge warn">Llenar</span>
      </div>`).join('') + '<div style="height:10px"></div>' : '';
    el.querySelectorAll('[data-formato]').forEach(c => c.onclick = () => {
      const t = terminados.find(x => x.id === c.dataset.formato);
      if (t) import('./mantenimiento_formato.js').then(m => m.abrirFormato({ session, cfg, trabajo: t }));
    });
  };
  // Solo los terminados en los últimos DIAS_FORMATO días (antes bajaba TODOS los de la
  // historia, con las firmas del formato, cada vez que se abría el Inicio). Un trabajo
  // terminado siempre lleva `fin` (la jornada y la oficina lo ponen al terminarlo); se
  // filtra por un solo campo para no necesitar un índice compuesto.
  const desdeFormatos = claveDia(new Date(Date.now() - DIAS_FORMATO * 86400000));
  offs_.push(db.collection(COL_TRABAJOS).where('fin', '>=', desdeFormatos).onSnapshot(snap => {
    terminados = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(t => t.estado === 'terminado');
    pintarFormatos();
  }, err => console.warn('[mantenimiento] trabajos terminados:', err.message)));

  // Firmas pendientes: jornadas de otros encargados donde me marcaron
  const pintarFirmas = () => {
    const el = container.querySelector('#mnt-firmas');
    if (!el) return;
    const desde = claveDia(new Date(Date.now() - DIAS_FIRMA * 86400000));
    const pend = ajenas.filter(j => !firmadas.has(j.id) && j.fecha >= desde);
    el.innerHTML = pend.length ? `<div class="ds-sec" style="margin-top:0">Firmas pendientes</div>` + pend.map(j => `
      <div class="mn-pend-firma" data-firmar-j="${esc(j.id)}">
        <span style="color:#fbbf24">${svg(ICO.firma, 20)}</span>
        <div style="flex:1;min-width:0">
          <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(j.subestacion || 'Jornada')}</div>
          <div style="font-size:12px;color:var(--text-3)">${esc(fechaTexto(j.fecha))} · registró ${esc(j.creadaPorNombre || '')}</div>
        </div>
        <span class="estado-badge warn">Firmar</span>
      </div>`).join('') + '<div style="height:10px"></div>' : '';
    el.querySelectorAll('[data-firmar-j]').forEach(c => c.onclick = () => {
      const j = ajenas.find(x => x.id === c.dataset.firmarJ);
      if (j) abrirParaFirmar({ session, jornada: j, yaFirmo: false });
    });
  };
  // Jornadas de otros donde estoy en el personal, y las firmas que ya hice
  offs_.push(db.collection(COL_JORNADAS).where('personalUids', 'array-contains', session.uid).onSnapshot(snap => {
    ajenas = snap.docs.map(d => ({ id: d.id, ...d.data() })).filter(j => j.creadaPor !== session.uid)
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    pintar();
  }, err => console.warn('[mantenimiento] personal:', err.message)));
  offs_.push(db.collection(COL_FIRMAS).where('uid', '==', session.uid).onSnapshot(snap => {
    firmadas = new Set(snap.docs.map(d => d.data().jornadaId));
    pintar();
  }, err => console.warn('[mantenimiento] firmas:', err.message)));

  offs_.push(suscribirConfig(c => { cfg = c; pintar(); }));
  // Solo las suyas (las reglas no le dejan leer las de otros). Se ordenan aquí
  // para no necesitar un índice compuesto.
  offs_.push(db.collection(COL_JORNADAS).where('creadaPor', '==', session.uid).onSnapshot(snap => {
    jornadas = snap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)) || (b.creadaEn?.seconds || 0) - (a.creadaEn?.seconds || 0));
    pintar();
  }, err => {
    console.warn('[mantenimiento]', err.message);
    const cont = container.querySelector('#mnt-lista');
    if (cont) cont.innerHTML = `<div class="dev-module"><div class="dev-title">No se pudieron cargar tus jornadas</div><p>${esc(err.code === 'permission-denied' ? 'Falta el permiso en las reglas de Firestore (avísale a la oficina).' : err.message)}</p></div>`;
  }));

  const pintarCola = async () => {
    const n = await cuantasPendientes();
    const el = container.querySelector('#mnt-cola');
    if (!el) return;
    const err = ultimoError();
    el.innerHTML = n ? `<div class="mn-aviso-cola">${svg(ICO.nube, 18)}<div><b>${n} foto${n !== 1 ? 's' : ''} por subir.</b>
      ${navigator.onLine === false ? 'Sin señal: suben solas al volver.' : 'Subiendo…'}${err ? `<div style="color:#fca5a5;margin-top:2px">${esc(err)}</div>` : ''}</div></div>` : '';
  };
  offs_.push(alCambiar(pintarCola));
  const onl = () => pintarCola();
  window.addEventListener('online', onl); window.addEventListener('offline', onl);
  offs_.push(() => { window.removeEventListener('online', onl); window.removeEventListener('offline', onl); });
  pintarCola();
}

function tarjeta(j) {
  const n = (j.fotos || []).length, acts = listaActividades(j).length;
  const pres = (j.personal || []).length;
  return `<div class="orden-card" data-j="${esc(j.id)}" style="align-items:center">
    <div style="flex:1;min-width:0">
      <div style="font-size:14px;font-weight:700;color:var(--text)">${esc(j.subestacion || 'Sin subestación')}</div>
      <div style="font-size:12px;color:var(--text-3);margin-top:2px">${esc(fechaTexto(j.fecha))}${j.llegada ? ` · ${esc(j.llegada)}${j.salida ? '–' + esc(j.salida) : ''}` : ''}</div>
      <div style="font-size:11.5px;color:var(--text-4);margin-top:3px">${textoDia(j) ? `<b style="color:var(--mn-light);font-weight:600">${esc(textoDia(j))}</b> · ` : ''}${acts} actividad${acts !== 1 ? 'es' : ''} · ${n} foto${n !== 1 ? 's' : ''} · ${pres} persona${pres !== 1 ? 's' : ''}</div>
    </div>
    ${j.estado === 'cerrada' ? '<span class="estado-badge ok">Cerrada</span>' : '<span class="estado-badge info">Abierta</span>'}
    <span style="color:var(--text-4);margin-left:4px">${svg(ICO.chev, 16)}</span>
  </div>`;
}

