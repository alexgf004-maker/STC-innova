/**
 * js/views/mantenimiento_revision.js
 * Revisión de vehículo antes de salir (Mantenimiento no eléctrico). Es la hoja
 * "Check list Cuadrilla" de papel:
 *   Revisión de vehículo        equipo N°, puntos con Sí / No y comentarios
 *   Equipos y herramientas      cantidad y Sí / No de cada una
 * Una por vehículo al día (id fecha_vehiculo); la llena cualquiera de la
 * cuadrilla. Sin la revisión del día no se puede iniciar la jornada
 * (mantenimiento.js). Mientras se llena se guarda un borrador en el teléfono.
 * Nada viene marcado y no hay "marcar todo": es un checklist, cada punto se
 * marca uno por uno y no se guarda mientras falte alguno (lo pidió la oficina).
 *
 * También la usa Cambio de medidores (js/revision_vehiculo.js) con otro
 * `destino`: su colección, una por pareja al día y sus herramientas.
 *
 * Firmas: la firman TODOS los que van en el vehículo, cada uno desde su
 * teléfono. Quien la llena firma al guardar; los demás, después, desde
 * verRevision. En Mantenimiento quien la llena marca quiénes van (del personal
 * asignado al área); en Cambios son los dos de la pareja (destino.integrantes).
 * Se guarda personal [{ uid, nombre }], personalUids y firmas { uid: { nombre,
 * imagen, firmadoEn } }. Mientras falte una firma no se ven las órdenes
 * (Cambios) ni se inicia la jornada (Mantenimiento): ver faltanFirmas.
 *
 * Kilometraje: se pide junto al vehículo y no puede ser menor al último de ese
 * vehículo (js/kilometraje.js); se guarda en la revisión (kilometraje,
 * kmAnterior) y como último del vehículo (vehiculos_km), en el mismo batch.
 *
 * Los vehículos (cfg.vehiculos) vienen de la lista única de la empresa (js/flota.js).
 *
 * Exporta: abrirRevision({ session, cfg, revisionesHoy, onGuardada, destino }),
 *          verRevision(r, { session, onCambio }), htmlRevision(r), cerrarHojaRevision()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { mejorarSelects } from '../selector.js';
import { abrirPad } from '../firma_pad.js';
import { leerUltimoKm, validarKm, textoUltimo, datosKm, refKm, textoKm } from '../kilometraje.js';
import { buscarEnLista } from '../flota.js';
import { COL_REVISIONES, idRevision, claveDia, fechaLarga, horaTexto, fallasRevision, faltanFirmas, personalAsignado } from '../mantenimiento_comun.js';

const ID = 'mn-hoja-revision';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
  firma:  '<path d="M3 17c3-4 5-9 7-9s-1 9 2 9 3-5 5-5 2 3 4 3"/><line x1="3" y1="21" x2="21" y2="21"/>',
  doc:    '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
};
// Colección de una revisión (las parejas: Cambios, Caracterización, Reclamos, AMI; si no, Mantenimiento)
const COL_PAREJAS = { CAMBIOS: 'cambios_revisiones', Caracterizacion: 'caracterizacion_revisiones', Reclamos: 'reclamos_revisiones', AMI: 'ami_revisiones' };
const colDe = r => COL_PAREJAS[r?.area] || COL_REVISIONES;
const BORRADOR = 'mant_revision_borrador';
const idVehiculo = nombre => String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'SIN-NUMERO';

export function cerrarHojaRevision() { document.getElementById(ID)?.remove(); }

function hoja(titulo, sub) {
  cerrarHojaRevision();
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>${titulo}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${sub}</div></div>
        <button class="mn-icono" id="mnr-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body" id="mnr-cuerpo"></div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarHojaRevision(); });
  el.querySelector('#mnr-x').onclick = cerrarHojaRevision;
  return el.querySelector('#mnr-cuerpo');
}

// Bloque numerado (mismo diseño que la hoja de la jornada)
const bloque = (n, titulo, cuerpo, meta = '', id = '') => `
  <div class="mn-bloque"${id ? ` id="${id}"` : ''}>
    <div class="mn-bloque-cab"><span class="mn-num">${n}</span><div class="mn-bloque-tit">${titulo}</div>${meta ? `<span class="mn-bloque-meta">${meta}</span>` : ''}</div>
    ${cuerpo}
  </div>`;
const ICO_SI = '<polyline points="20 6 9 17 4 12"/>', ICO_NO = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';

/** HTML de solo lectura de una revisión (técnico y oficina). */
export function htmlRevision(r) {
  const est = ok => ok === true ? '<span class="mn-ck-est si">Sí</span>' : ok === false ? '<span class="mn-ck-est no">No</span>' : '<span class="mn-ck-est">—</span>';
  const fila = (x, cant) => `<div class="mn-ck ${x.ok === true ? 'si' : x.ok === false ? 'no' : ''}"><div class="mn-ck-txt">${esc(x.nombre)}${cant && x.cantidad ? ` <span class="mn-cant">x${esc(x.cantidad)}</span>` : ''}</div>${est(x.ok)}</div>`;
  const fallas = fallasRevision(r);
  return `
    <div class="mn-bloque">
      <div class="mn-fila"><span>Equipo N°</span><b>${esc(r.vehiculo)}</b></div>
      ${r.kilometraje != null ? `<div class="mn-fila"><span>Kilometraje</span><b>${esc(textoKm(r.kilometraje))}${r.kmAnterior != null ? ` <span style="font-weight:500;color:var(--text-3)">(+${esc(Number(r.kilometraje - r.kmAnterior).toLocaleString('es-SV'))})</span>` : ''}</b></div>` : ''}
      ${r.pareja ? `<div class="mn-fila"><span>Pareja</span><b>${esc(r.pareja)}</b></div>` : ''}
      <div class="mn-fila"><span>Revisado por</span><b>${esc(r.revisadoPorNombre)}${r.revisadaEn ? ' · ' + esc(horaTexto(r.revisadaEn)) : ''}</b></div>
    </div>
    ${fallas.length ? `<div class="mn-fallas"><b>${fallas.length} punto${fallas.length !== 1 ? 's' : ''} en "No":</b> ${fallas.map(esc).join(', ')}</div>` : '<div class="mn-firmado" style="margin:0 0 12px">Todo en "Sí".</div>'}
    ${bloque(1, 'Revisión de vehículo', (r.puntos || []).map(p => fila(p)).join(''))}
    ${bloque(2, 'Comentarios', `<div style="white-space:pre-wrap;font-size:13.5px;color:#f1f5f9">${esc(r.comentarios) || '<span style="color:var(--text-4)">Sin comentarios</span>'}</div>`)}
    ${bloque(3, 'Equipos y herramientas', (r.herramientas || []).map(h => fila(h, true)).join(''))}
    ${(r.personal || []).length ? bloque(4, 'Firmas', htmlFirmas(r)) : ''}`;
}

// Cada persona con su firma (o "Falta firmar")
function htmlFirmas(r) {
  const firmas = r.firmas || {};
  return (r.personal || []).map(p => {
    const f = firmas[p.uid];
    return `<div class="mn-ck ${f ? 'si' : ''}"><div class="mn-ck-txt">${esc(p.nombre)}</div>
      ${f?.imagen ? `<img class="mn-firma-mini" src="${esc(f.imagen)}" alt="Firma"/>` : '<span class="estado-badge warn">Falta firmar</span>'}</div>`;
  }).join('');
}

/**
 * Ver una revisión ya hecha. Con `session` (el técnico): botón para ver el
 * formato en PDF y, si le falta firmar, para firmarla desde su teléfono.
 * onCambio(revision) cuando firma.
 */
export function verRevision(r, { session = null, onCambio } = {}) {
  const c = hoja('Revisión de vehículo', esc(fechaLarga(r.fecha)));
  const pintar = () => {
    const meFalta = session && faltanFirmas(r).some(p => p.uid === session.uid);
    const faltan = faltanFirmas(r);
    c.innerHTML = `
      ${meFalta ? `<div class="mn-nota" style="margin:0 0 10px">Revisa que todo esté bien y fírmala. ${faltan.length > 1 ? `También falta: ${faltan.filter(p => p.uid !== session.uid).map(p => esc(p.nombre)).join(', ')}.` : ''}</div>
        <button class="btn-primary full" id="mnr-firmar" style="margin:0 0 12px">${svg(ICO.firma, 16)}<span style="margin-left:6px">Firmar la revisión</span></button>`
        : session && faltan.length ? `<div class="mn-nota" style="margin:0 0 10px">Falta la firma de ${faltan.map(p => esc(p.nombre)).join(', ')}, desde su teléfono.</div>` : ''}
      ${session ? `<button class="btn-action outline" id="mnr-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}Ver formato (PDF)</button>` : ''}
      ${htmlRevision(r)}`;
    c.querySelector('#mnr-pdf')?.addEventListener('click', async () => {
      // La pestaña de la vista previa se abre en el mismo toque (si no, el teléfono la bloquea)
      const ventana = /Android/i.test(navigator.userAgent || '') ? null : (() => { try { return window.open('', '_blank'); } catch { return null; } })();
      try { await (await import('../mantenimiento_pdf.js')).descargarRevisionPdf(r, { abrir: true, ventana }); }
      catch (err) { try { ventana?.close(); } catch {} toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
    });
    c.querySelector('#mnr-firmar')?.addEventListener('click', () => abrirPad(session.displayName || '', imagen => {
      const firma = { nombre: session.displayName || '', imagen, firmadoEn: Date.now() };
      // Sin await: sin señal se manda al volver
      db.collection(colDe(r)).doc(r.id).update({ [`firmas.${session.uid}`]: firma })
        .catch(err => toast('No se pudo guardar la firma: ' + (err.code === 'permission-denied' ? 'no estás en esta revisión o falta el permiso' : err.message), 'error', 7000));
      r = { ...r, firmas: { ...(r.firmas || {}), [session.uid]: firma } };
      toast(faltanFirmas(r).length ? 'Firma guardada' : 'Firma guardada. Ya firmaron todos.', 'ok');
      pintar();
      onCambio?.(r);
    }));
  };
  pintar();
}

/**
 * Llenar la revisión de un vehículo. `revisionesHoy`: las de hoy (para no
 * repetir un vehículo ya revisado). onGuardada(revision) al guardar.
 */
export function abrirRevision({ session, cfg, revisionesHoy = [], onGuardada, destino = null }) {
  const fecha = claveDia();
  // Dónde se guarda: por defecto Mantenimiento (una por vehículo al día)
  const d = destino || {
    col: COL_REVISIONES, porVehiculo: true, extra: {}, clave: 'mant', areaKm: 'Mantenimiento',
    idDoc: st => idRevision(fecha, st.vehiculoId), listo: 'Ya puedes iniciar la jornada.',
  };
  const BORR = d.clave === 'mant' ? BORRADOR : `${BORRADOR}_${d.clave}`;
  let b = null;
  try { b = JSON.parse(localStorage.getItem(BORR) || 'null'); } catch {}
  if (!b || b.fecha !== fecha) b = null;
  const yo = { uid: session.uid, nombre: session.displayName || '' };
  const st = {
    vehiculoId: b?.vehiculoId || '', vehiculo: b?.vehiculo || '', km: b?.km || '',
    // Quiénes van (firman todos) y la firma de quien la llena
    van: Array.isArray(b?.van) && b.van.length ? b.van : [yo.uid], vanTocado: !!b?.vanTocado, firma: b?.firma || '',
    puntos: cfg.puntosVehiculo.map(n => ({ nombre: n, ok: b?.puntos?.find(x => x.nombre === n)?.ok ?? null })),
    herramientas: cfg.herramientas.map(n => { const x = b?.herramientas?.find(y => y.nombre === n); return { nombre: n, cantidad: x?.cantidad || '', ok: x?.ok ?? null }; }),
    comentarios: b?.comentarios || '',
  };
  const guardarBorrador = () => { try { localStorage.setItem(BORR, JSON.stringify({ fecha, ...st })); } catch {} };
  // Personal que puede ir: Mantenimiento elige del personal del área; Cambios es la pareja
  let gente = [yo];
  const c = hoja('Revisión de vehículo', `${esc(fechaLarga(fecha))} · antes de salir`);
  const yaHecha = id => d.porVehiculo ? revisionesHoy.find(r => r.vehiculoId === id) : null;
  const enLista = cfg.vehiculos.some(v => v.id === st.vehiculoId);
  // Selector Sí / No (nada marcado hasta que se toque)
  const sn = (k, i, ok) => `<div class="mn-seg mn-sn-par" data-k="${k}" data-i="${i}">
      <button type="button" class="mn-sn si ${ok === true ? 'on' : ''}" data-v="1">${svg(ICO_SI, 13)}Sí</button>
      <button type="button" class="mn-sn no ${ok === false ? 'on' : ''}" data-v="0">${svg(ICO_NO, 13)}No</button></div>`;
  const estado = ok => ok === true ? 'si' : ok === false ? 'no' : '';
  c.innerHTML = `
    ${bloque(1, 'Vehículo', `
      <select class="form-input" id="mnr-veh" data-titulo="Vehículo (equipo N°)">
        <option value="">Elige el equipo N°…</option>
        ${cfg.vehiculos.map(v => `<option value="${esc(v.id)}" ${v.id === st.vehiculoId ? 'selected' : ''}>${esc(v.nombre)}${yaHecha(v.id) ? ' (ya revisado hoy)' : ''}</option>`).join('')}
        <option value="__otro" ${st.vehiculo && !enLista ? 'selected' : ''}>Otro (escribirlo)</option>
      </select>
      <input class="form-input" id="mnr-veh-otro" placeholder="Número o placa del vehículo" value="${st.vehiculo && !enLista ? esc(st.vehiculo) : ''}" style="margin-top:8px;${st.vehiculo && !enLista ? '' : 'display:none'}"/>
      <div class="mn-nota" id="mnr-veh-igual" style="margin-top:6px;display:none"></div>
      ${!cfg.vehiculos.length ? '<div class="mn-nota">La oficina todavía no ha cargado los vehículos: escríbelo con "Otro".</div>' : ''}
      <div id="mnr-km-caja">
        <input class="form-input" id="mnr-km" type="number" inputmode="numeric" min="0" placeholder="Kilometraje" value="${esc(st.km)}" style="margin-top:8px"/>
        <div class="mn-nota" id="mnr-km-ult" style="margin-top:6px"></div>
      </div>
      <div id="mnr-ya"></div>`, '', 'mnr-b-veh')}
    <div id="mnr-form">
      ${bloque(2, 'Revisión de vehículo', st.puntos.map((p, i) => `<div class="mn-ck ${estado(p.ok)}"><div class="mn-ck-txt">${esc(p.nombre)}</div>${sn('p', i, p.ok)}</div>`).join(''), '<span id="mnr-n-p"></span>', 'mnr-b-p')}
      ${bloque(3, 'Comentarios', `<textarea class="form-input" id="mnr-com" rows="2" placeholder="Algo que la oficina deba saber del vehículo (opcional)" style="resize:vertical">${esc(st.comentarios)}</textarea>`)}
      ${bloque(4, 'Equipos y herramientas', `<div class="mn-nota" style="margin:-6px 0 10px">Marca cada una. La cantidad es opcional.</div>`
        + st.herramientas.map((h, i) => `<div class="mn-ck ${estado(h.ok)}">
          <div class="mn-ck-txt">${esc(h.nombre)}</div>
          <input class="form-input mn-cant-in" type="number" inputmode="numeric" min="0" data-cant="${i}" value="${esc(h.cantidad)}" placeholder="Cant."/>
          ${sn('h', i, h.ok)}</div>`).join(''), '<span id="mnr-n-h"></span>', 'mnr-b-h')}
      ${bloque(5, d.porVehiculo ? 'Quiénes van y firmas' : 'Firmas', `
        <div id="mnr-gente"><div class="mn-nota">Cargando…</div></div>
        <div class="mn-nota" style="margin:8px 0 10px">${d.porVehiculo ? 'Vienen marcados los asignados hoy: desmarca a quien no va en este vehículo.' : 'Firman los dos de la pareja.'} Tú firmas ahora; los demás, desde su teléfono. Mientras falte una firma, ${d.porVehiculo ? 'no se puede iniciar la jornada' : 'no se ven las órdenes ni el mapa'}.</div>
        <div id="mnr-mifirma"></div>`, '', 'mnr-b-firma')}
      <div class="mn-pie">
        <div class="mn-progreso" id="mnr-prog"><span id="mnr-prog-txt"></span><div class="mn-progreso-bar"><i id="mnr-prog-bar"></i></div></div>
        <button class="btn-primary full" id="mnr-guardar">${svg(ICO.check, 16)}<span style="margin-left:6px">Guardar revisión</span></button>
      </div>
    </div>`;

  mejorarSelects(c);

  const pintarGente = () => {
    const el = c.querySelector('#mnr-gente');
    if (!el) return;
    if (d.porVehiculo) {
      el.innerHTML = `<div class="mn-chips">${gente.map(p => `<button type="button" class="mn-chip-sel ${st.van.includes(p.uid) ? 'on' : ''}" data-van="${esc(p.uid)}" ${p.uid === yo.uid ? 'disabled' : ''}>${esc(p.nombre)}${p.uid === yo.uid ? ' (tú)' : ''}</button>`).join('')}</div>`;
      el.querySelectorAll('[data-van]').forEach(bt => bt.onclick = () => {
        const u = bt.dataset.van;
        st.van = st.van.includes(u) ? st.van.filter(x => x !== u) : [...st.van, u];
        st.vanTocado = true;
        bt.classList.toggle('on', st.van.includes(u));
        guardarBorrador();
      });
    } else {
      el.innerHTML = `<div class="mn-chips">${gente.map(p => `<span class="mn-chip-sel on">${esc(p.nombre)}${p.uid === yo.uid ? ' (tú)' : ''}</span>`).join('')}</div>`;
    }
  };
  const pintarMiFirma = () => {
    const el = c.querySelector('#mnr-mifirma');
    el.innerHTML = st.firma
      ? `<img class="mt-firma-img" src="${esc(st.firma)}" alt="Tu firma"/><button type="button" class="btn-action outline" id="mnr-firmar" style="margin-top:8px;height:38px;font-size:12px">Volver a firmar</button>`
      : `<button type="button" class="btn-action ${document.body.dataset.area || 'mn'}" id="mnr-firmar">${svg(ICO.firma, 16)}Firmar</button>`;
    el.querySelector('#mnr-firmar').onclick = () => abrirPad(yo.nombre, img => { st.firma = img; guardarBorrador(); pintarMiFirma(); contar(); });
  };
  // Mantenimiento: el personal asignado al área; Cambios: la pareja (destino.integrantes)
  (d.porVehiculo ? personalAsignado().then(l => l.map(p => ({ uid: p.uid, nombre: p.nombre })))
    : d.integrantes ? d.integrantes() : Promise.resolve([]))
    .then(lista => {
      const m = new Map([[yo.uid, yo], ...lista.filter(p => p.uid).map(p => [p.uid, { uid: p.uid, nombre: p.nombre }])]);
      gente = [...m.values()].sort((a, z) => (a.uid === yo.uid ? -1 : z.uid === yo.uid ? 1 : a.nombre.localeCompare(z.nombre, 'es')));
      st.van = st.van.filter(u => m.has(u));
      // Mantenimiento: vienen marcados todos los asignados hoy, menos los que ya
      // van en otro vehículo revisado hoy (quien la llena desmarca a quien no va)
      if (d.porVehiculo && !st.vanTocado) {
        const enOtro = new Set(revisionesHoy.flatMap(r => r.personalUids || []));
        st.van = gente.map(p => p.uid).filter(u => u === yo.uid || !enOtro.has(u));
      }
      if (!st.van.includes(yo.uid)) st.van.unshift(yo.uid);
      pintarGente();
    })
    .catch(() => pintarGente());   // sin señal: solo quien la llena
  pintarMiFirma();

  // Rediseño A: tocar el título de una sección la pliega; la de puntos y la de
  // herramientas se pliegan solas al quedar completas (se ve lo que falta)
  c.querySelectorAll('#mnr-b-p .mn-bloque-cab, #mnr-b-h .mn-bloque-cab').forEach(h => {
    h.classList.add('plegable');
    h.onclick = () => h.parentElement.classList.toggle('plegado');
  });
  const yaListo = new Set();
  const plegarSiListo = (id, listo) => {
    const el = c.querySelector('#' + id);
    if (listo && !yaListo.has(id)) { yaListo.add(id); el.classList.add('plegado'); }
    if (!listo) yaListo.delete(id);
  };
  // Cuántos van marcados (por bloque y en total)
  const contar = () => {
    const np = st.puntos.filter(p => p.ok !== null).length, nh = st.herramientas.filter(h => h.ok !== null).length;
    const tot = st.puntos.length + st.herramientas.length + 1, hechos = np + nh + (st.firma ? 1 : 0);
    c.querySelector('#mnr-b-firma').classList.toggle('listo', !!st.firma);
    c.querySelector('#mnr-n-p').textContent = `${np} de ${st.puntos.length}`;
    c.querySelector('#mnr-n-h').textContent = `${nh} de ${st.herramientas.length}`;
    c.querySelector('#mnr-b-p').classList.toggle('listo', np === st.puntos.length);
    c.querySelector('#mnr-b-h').classList.toggle('listo', nh === st.herramientas.length);
    plegarSiListo('mnr-b-p', np === st.puntos.length);
    plegarSiListo('mnr-b-h', nh === st.herramientas.length);
    c.querySelector('#mnr-b-veh').classList.toggle('listo', !!st.vehiculoId && st.km !== '');
    c.querySelector('#mnr-prog-txt').textContent = `Marcados ${hechos} de ${tot}`;
    c.querySelector('#mnr-prog-bar').style.width = `${tot ? Math.round(hechos * 100 / tot) : 0}%`;
    c.querySelector('#mnr-prog').classList.toggle('completo', hechos === tot);
  };

  const veh = c.querySelector('#mnr-veh'), otro = c.querySelector('#mnr-veh-otro');
  // Último kilometraje del vehículo elegido (para no dejar bajar el número)
  let ult = null, ultDe = '', ultCarga = null, ultTimer = null;
  const cargarUltimo = () => {
    const id = st.vehiculoId, txt = c.querySelector('#mnr-km-ult');
    if (!id) { ult = null; ultDe = ''; ultCarga = null; txt.textContent = ''; return null; }
    if (ultDe === id && ultCarga) return ultCarga;
    ultDe = id; txt.textContent = 'Buscando el último kilometraje…';
    ultCarga = leerUltimoKm(id).then(u => { if (ultDe === id) { ult = u; txt.textContent = textoUltimo(u); } return u; });
    return ultCarga;
  };
  const revisarYa = () => {
    const r = st.vehiculoId && yaHecha(st.vehiculoId);
    c.querySelector('#mnr-ya').innerHTML = r
      ? `<div class="mn-firmado" style="margin-top:10px">${svg(ICO.check, 18)}<div><b>Este vehículo ya se revisó hoy</b><div style="font-size:12px;opacity:.85">Lo revisó ${esc(r.revisadoPorNombre)} a las ${esc(horaTexto(r.revisadaEn))}. No hace falta repetirla.</div>
          <button type="button" class="btn-action outline" id="mnr-ver" style="margin-top:8px;height:34px;font-size:12px">Ver la revisión</button></div></div>` : '';
    c.querySelector('#mnr-form').style.display = r ? 'none' : '';
    c.querySelector('#mnr-km-caja').style.display = r ? 'none' : '';
    if (!r) cargarUltimo();
    c.querySelector('#mnr-ver')?.addEventListener('click', () => verRevision(r, { session }));
    contar();
  };
  // Escrito con "Otro": si es uno de la lista (aunque lleve otros espacios o
  // guiones), se guarda como ese para no partir su kilometraje en dos.
  const igual = c.querySelector('#mnr-veh-igual');
  const deOtro = () => {
    const txt = otro.value.trim(), m = txt ? buscarEnLista(cfg.vehiculos, txt) : null;
    st.vehiculo = m ? m.nombre : txt;
    st.vehiculoId = m ? m.id : txt ? idVehiculo(txt) : '';
    igual.textContent = m ? `Es el ${m.nombre} de la lista: se guarda como ese.` : '';
    igual.style.display = m ? '' : 'none';
  };
  veh.onchange = () => {
    otro.style.display = veh.value === '__otro' ? '' : 'none';
    const v = cfg.vehiculos.find(x => x.id === veh.value);
    if (veh.value === '__otro') { deOtro(); otro.focus(); }
    else { st.vehiculoId = v ? v.id : ''; st.vehiculo = v ? v.nombre : ''; igual.style.display = 'none'; }
    guardarBorrador(); revisarYa();
  };
  otro.oninput = () => {
    deOtro(); guardarBorrador();
    clearTimeout(ultTimer); ultTimer = setTimeout(revisarYa, 600);   // espera a que termine de escribir
  };
  c.querySelector('#mnr-km').oninput = e => { st.km = e.target.value.replace(/[^\d]/g, ''); guardarBorrador(); contar(); };
  c.querySelectorAll('.mn-sn-par').forEach(par => par.querySelectorAll('.mn-sn').forEach(btn => btn.onclick = () => {
    const lista = par.dataset.k === 'p' ? st.puntos : st.herramientas;
    const ok = btn.dataset.v === '1';
    lista[+par.dataset.i].ok = ok;
    par.querySelectorAll('.mn-sn').forEach(x => x.classList.toggle('on', x === btn));
    const fila = par.closest('.mn-ck');
    fila.classList.remove('falta', 'si', 'no');
    fila.classList.add(ok ? 'si' : 'no');
    guardarBorrador(); contar();
  }));
  c.querySelectorAll('[data-cant]').forEach(inp => inp.oninput = () => { st.herramientas[+inp.dataset.cant].cantidad = inp.value.replace(/[^\d]/g, ''); guardarBorrador(); });
  c.querySelector('#mnr-com').oninput = e => { st.comentarios = e.target.value; guardarBorrador(); };
  revisarYa();

  c.querySelector('#mnr-guardar').onclick = async () => {
    if (!st.vehiculoId) { toast('Elige el vehículo', 'warn'); veh.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (yaHecha(st.vehiculoId)) { toast('Ese vehículo ya se revisó hoy', 'warn'); return; }
    const ultimo = await cargarUltimo();
    const vk = validarKm(st.km, ultimo);
    if (vk.error) { toast(vk.error, 'warn', 7000); c.querySelector('#mnr-km').focus(); return; }
    if (vk.confirmar && !window.confirm(vk.confirmar)) { c.querySelector('#mnr-km').focus(); return; }
    const faltan = [];
    c.querySelectorAll('.mn-sn-par').forEach(par => {
      const x = (par.dataset.k === 'p' ? st.puntos : st.herramientas)[+par.dataset.i];
      if (x.ok === null) { faltan.push(par.closest('.mn-ck')); par.closest('.mn-ck').classList.add('falta'); }
    });
    if (faltan.length) {
      faltan.forEach(f => f.closest('.mn-bloque')?.classList.remove('plegado'));
      toast(`Faltan ${faltan.length} por marcar (Sí o No)`, 'warn');
      faltan[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    if (!st.firma) { toast('Falta tu firma', 'warn'); c.querySelector('#mnr-b-firma').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    const ref = db.collection(d.col).doc(d.idDoc(st));
    // Otro compañero pudo revisarlo mientras tanto
    try {
      const ya = await ref.get();
      if (ya.exists) {
        toast(`${d.porVehiculo ? 'Ese vehículo ya lo revisó' : 'Ya la hizo'} ${ya.data().revisadoPorNombre || 'otro compañero'} hoy`, 'warn', 6000);
        try { localStorage.removeItem(BORR); } catch {}
        cerrarHojaRevision();
        onGuardada?.({ id: ya.id, ...ya.data() });
        return;
      }
    } catch {}
    const r = {
      ...d.extra,
      fecha, vehiculoId: st.vehiculoId, vehiculo: st.vehiculo,
      puntos: st.puntos.map(p => ({ nombre: p.nombre, ok: p.ok })),
      comentarios: st.comentarios.trim(),
      herramientas: st.herramientas.map(h => ({ nombre: h.nombre, cantidad: h.cantidad ? +h.cantidad : null, ok: h.ok })),
      revisadoPor: session.uid, revisadoPorNombre: session.displayName || '',
      revisadaEn: Date.now(),
    };
    // Quiénes firman (todos los que van) y la firma de quien la llena
    const van = d.porVehiculo ? gente.filter(p => st.van.includes(p.uid)) : gente;
    r.personal = van.map(p => ({ uid: p.uid, nombre: p.nombre }));
    r.personalUids = r.personal.map(p => p.uid);
    r.firmas = { [yo.uid]: { nombre: yo.nombre, imagen: st.firma, firmadoEn: Date.now() } };
    // Kilometraje: en la revisión y como último del vehículo, juntos (si uno no pasa, no se guarda ninguno)
    r.kilometraje = +st.km;
    r.kmAnterior = ultimo && ultimo.km != null ? ultimo.km : null;
    const lote = db.batch();
    lote.set(ref, r);
    lote.set(refKm(st.vehiculoId), datosKm({ area: d.areaKm, vehiculoId: st.vehiculoId, vehiculo: st.vehiculo, km: r.kilometraje, fecha, revisionId: ref.id, session }));
    lote.commit().catch(err => toast('No se pudo guardar la revisión: ' + (err.code === 'permission-denied' ? 'el kilometraje es menor al último registrado, ese vehículo ya se revisó hoy o falta el permiso' : err.message), 'error', 9000));
    try { localStorage.removeItem(BORR); } catch {}
    const fallas = fallasRevision(r), sinFirmar = faltanFirmas(r);
    toast(sinFirmar.length ? `Revisión guardada. Falta la firma de ${sinFirmar.map(p => p.nombre).join(', ')} desde su teléfono.`
      : fallas.length ? `Revisión guardada. ${fallas.length} en "No": la oficina lo verá.` : `Revisión guardada. ${d.listo}`, sinFirmar.length || fallas.length ? 'warn' : 'ok', 6000);
    cerrarHojaRevision();
    onGuardada?.({ id: ref.id, ...r });
  };
}
