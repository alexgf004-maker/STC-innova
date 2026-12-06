/**
 * js/views/mantenimiento_revision.js
 * Revisión de vehículo antes de salir (Mantenimiento no eléctrico). Es la hoja
 * "Check list Cuadrilla" de papel:
 *   Revisión de vehículo        equipo N°, puntos con Sí / No y comentarios
 *   Equipos y herramientas      cantidad y Sí / No de cada una
 * Una por vehículo al día (id fecha_vehiculo); la llena cualquiera de la
 * cuadrilla. Sin la revisión del día no se puede iniciar la jornada
 * (mantenimiento.js). Mientras se llena se guarda un borrador en el teléfono.
 *
 * Exporta: abrirRevision({ session, cfg, revisionesHoy, onGuardada }),
 *          verRevision(r), htmlRevision(r), cerrarHojaRevision()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { COL_REVISIONES, idRevision, claveDia, fechaLarga, horaTexto, fallasRevision } from '../mantenimiento_comun.js';

const ID = 'mn-hoja-revision';
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
};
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

/** HTML de solo lectura de una revisión (técnico y oficina). */
export function htmlRevision(r) {
  const sn = ok => ok === true ? '<span class="mn-sn si on">Sí</span>' : ok === false ? '<span class="mn-sn no on">No</span>' : '<span class="mn-sn">—</span>';
  const fallas = fallasRevision(r);
  return `
    <div class="ds-card" style="margin-bottom:12px">
      <div class="mn-fila"><span>Equipo N°</span><b>${esc(r.vehiculo)}</b></div>
      <div class="mn-fila"><span>Revisado por</span><b>${esc(r.revisadoPorNombre)}${r.revisadaEn ? ' · ' + esc(horaTexto(r.revisadaEn)) : ''}</b></div>
    </div>
    ${fallas.length ? `<div class="mn-fallas"><b>${fallas.length} punto${fallas.length !== 1 ? 's' : ''} en "No":</b> ${fallas.map(esc).join(', ')}</div>` : '<div class="mn-firmado" style="margin:0 0 12px">Todo en "Sí".</div>'}
    <div class="mn-sec" style="margin-top:4px">Revisión de vehículo</div>
    ${(r.puntos || []).map(p => `<div class="mn-rev-fila ${p.ok === false ? 'mal' : ''}"><span>${esc(p.nombre)}</span>${sn(p.ok)}</div>`).join('')}
    <div class="mn-sec">Comentarios</div>
    <div class="ds-card" style="white-space:pre-wrap;font-size:13.5px">${esc(r.comentarios) || '<span style="color:var(--text-4)">Sin comentarios</span>'}</div>
    <div class="mn-sec">Equipos y herramientas</div>
    ${(r.herramientas || []).map(h => `<div class="mn-rev-fila ${h.ok === false ? 'mal' : ''}"><span>${esc(h.nombre)}${h.cantidad ? ` <b class="mn-cant">x${esc(h.cantidad)}</b>` : ''}</span>${sn(h.ok)}</div>`).join('')}`;
}

/** Ver una revisión ya hecha (de solo lectura). */
export function verRevision(r) {
  const c = hoja('Revisión de vehículo', esc(fechaLarga(r.fecha)));
  c.innerHTML = htmlRevision(r);
}

/**
 * Llenar la revisión de un vehículo. `revisionesHoy`: las de hoy (para no
 * repetir un vehículo ya revisado). onGuardada(revision) al guardar.
 */
export function abrirRevision({ session, cfg, revisionesHoy = [], onGuardada }) {
  const fecha = claveDia();
  let b = null;
  try { b = JSON.parse(localStorage.getItem(BORRADOR) || 'null'); } catch {}
  if (!b || b.fecha !== fecha) b = null;
  const st = {
    vehiculoId: b?.vehiculoId || '', vehiculo: b?.vehiculo || '',
    puntos: cfg.puntosVehiculo.map(n => ({ nombre: n, ok: b?.puntos?.find(x => x.nombre === n)?.ok ?? null })),
    herramientas: cfg.herramientas.map(n => { const x = b?.herramientas?.find(y => y.nombre === n); return { nombre: n, cantidad: x?.cantidad || '', ok: x?.ok ?? null }; }),
    comentarios: b?.comentarios || '',
  };
  const guardarBorrador = () => { try { localStorage.setItem(BORRADOR, JSON.stringify({ fecha, ...st })); } catch {} };
  const c = hoja('Revisión de vehículo', `${esc(fechaLarga(fecha))} · antes de salir`);
  const yaHecha = id => revisionesHoy.find(r => r.vehiculoId === id);
  const enLista = cfg.vehiculos.some(v => v.id === st.vehiculoId);
  const sn = (k, i, ok) => `<div class="mn-sn-par" data-k="${k}" data-i="${i}">
      <button type="button" class="mn-sn si ${ok === true ? 'on' : ''}" data-v="1">Sí</button>
      <button type="button" class="mn-sn no ${ok === false ? 'on' : ''}" data-v="0">No</button></div>`;
  c.innerHTML = `
    <div class="form-field">
      <div class="form-label">Equipo N° (vehículo)</div>
      <select class="form-input" id="mnr-veh">
        <option value="">Elige el vehículo…</option>
        ${cfg.vehiculos.map(v => `<option value="${esc(v.id)}" ${v.id === st.vehiculoId ? 'selected' : ''}>${esc(v.nombre)}${yaHecha(v.id) ? ' (ya revisado hoy)' : ''}</option>`).join('')}
        <option value="__otro" ${st.vehiculo && !enLista ? 'selected' : ''}>Otro (escribirlo)</option>
      </select>
      <input class="form-input" id="mnr-veh-otro" placeholder="Número o placa del vehículo" value="${st.vehiculo && !enLista ? esc(st.vehiculo) : ''}" style="margin-top:8px;${st.vehiculo && !enLista ? '' : 'display:none'}"/>
      ${!cfg.vehiculos.length ? '<div class="mn-nota">La oficina todavía no ha cargado los vehículos: escríbelo con "Otro".</div>' : ''}
      <div id="mnr-ya"></div>
    </div>
    <div id="mnr-form">
      <div class="mn-sec">Revisión de vehículo</div>
      ${st.puntos.map((p, i) => `<div class="mn-rev-fila"><span>${esc(p.nombre)}</span>${sn('p', i, p.ok)}</div>`).join('')}
      <div class="mn-sec">Comentarios</div>
      <textarea class="form-input" id="mnr-com" rows="2" placeholder="Algo que la oficina deba saber del vehículo" style="resize:vertical">${esc(st.comentarios)}</textarea>
      <div class="mn-sec" style="display:flex;align-items:center;gap:8px">Equipos y herramientas
        <button type="button" class="btn-action mn" id="mnr-todo-si" style="width:auto;height:30px;margin-left:auto;padding:0 12px;font-size:11.5px">Marcar todo Sí</button></div>
      <div class="mn-nota" style="margin:-6px 0 8px">Cantidad (opcional) y si va en el vehículo.</div>
      ${st.herramientas.map((h, i) => `<div class="mn-rev-fila">
        <span>${esc(h.nombre)}</span>
        <input class="form-input mn-cant-in" type="number" inputmode="numeric" min="0" data-cant="${i}" value="${esc(h.cantidad)}" placeholder="Cant."/>
        ${sn('h', i, h.ok)}</div>`).join('')}
      <button class="btn-primary full" id="mnr-guardar" style="margin-top:20px">${svg(ICO.check, 16)}<span style="margin-left:6px">Guardar revisión</span></button>
      <div class="mn-nota" style="text-align:center">Una revisión por vehículo al día. Con ella ya se puede iniciar la jornada.</div>
    </div>`;

  const veh = c.querySelector('#mnr-veh'), otro = c.querySelector('#mnr-veh-otro');
  const revisarYa = () => {
    const r = st.vehiculoId && yaHecha(st.vehiculoId);
    c.querySelector('#mnr-ya').innerHTML = r
      ? `<div class="mn-firmado" style="margin-top:10px">${svg(ICO.check, 18)}<div><b>Este vehículo ya se revisó hoy</b><div style="font-size:12px;opacity:.85">Lo revisó ${esc(r.revisadoPorNombre)} a las ${esc(horaTexto(r.revisadaEn))}. No hace falta repetirla.</div>
          <button type="button" class="btn-action outline" id="mnr-ver" style="margin-top:8px;height:34px;font-size:12px">Ver la revisión</button></div></div>` : '';
    c.querySelector('#mnr-form').style.display = r ? 'none' : '';
    c.querySelector('#mnr-ver')?.addEventListener('click', () => verRevision(r));
  };
  veh.onchange = () => {
    otro.style.display = veh.value === '__otro' ? '' : 'none';
    const v = cfg.vehiculos.find(x => x.id === veh.value);
    st.vehiculoId = v ? v.id : veh.value === '__otro' && otro.value.trim() ? idVehiculo(otro.value) : '';
    st.vehiculo = v ? v.nombre : veh.value === '__otro' ? otro.value.trim() : '';
    if (veh.value === '__otro') otro.focus();
    guardarBorrador(); revisarYa();
  };
  otro.oninput = () => { st.vehiculo = otro.value.trim(); st.vehiculoId = st.vehiculo ? idVehiculo(st.vehiculo) : ''; guardarBorrador(); revisarYa(); };
  c.querySelectorAll('.mn-sn-par').forEach(par => par.querySelectorAll('.mn-sn').forEach(btn => btn.onclick = () => {
    const lista = par.dataset.k === 'p' ? st.puntos : st.herramientas;
    lista[+par.dataset.i].ok = btn.dataset.v === '1';
    par.querySelectorAll('.mn-sn').forEach(x => x.classList.toggle('on', x === btn));
    par.closest('.mn-rev-fila').classList.remove('falta');
    guardarBorrador();
  }));
  c.querySelectorAll('[data-cant]').forEach(inp => inp.oninput = () => { st.herramientas[+inp.dataset.cant].cantidad = inp.value.replace(/[^\d]/g, ''); guardarBorrador(); });
  c.querySelector('#mnr-com').oninput = e => { st.comentarios = e.target.value; guardarBorrador(); };
  c.querySelector('#mnr-todo-si').onclick = () => {
    st.herramientas.forEach(h => { if (h.ok === null) h.ok = true; });
    c.querySelectorAll('.mn-sn-par[data-k="h"]').forEach(par => {
      const ok = st.herramientas[+par.dataset.i].ok;
      par.querySelectorAll('.mn-sn').forEach(x => x.classList.toggle('on', (x.dataset.v === '1') === ok));
      par.closest('.mn-rev-fila').classList.remove('falta');
    });
    guardarBorrador();
  };
  revisarYa();

  c.querySelector('#mnr-guardar').onclick = async () => {
    if (!st.vehiculoId) { toast('Elige el vehículo', 'warn'); veh.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
    if (yaHecha(st.vehiculoId)) { toast('Ese vehículo ya se revisó hoy', 'warn'); return; }
    const faltan = [];
    c.querySelectorAll('.mn-sn-par').forEach(par => {
      const x = (par.dataset.k === 'p' ? st.puntos : st.herramientas)[+par.dataset.i];
      if (x.ok === null) { faltan.push(par.closest('.mn-rev-fila')); par.closest('.mn-rev-fila').classList.add('falta'); }
    });
    if (faltan.length) {
      toast(`Faltan ${faltan.length} por marcar (Sí o No)`, 'warn');
      faltan[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    const ref = db.collection(COL_REVISIONES).doc(idRevision(fecha, st.vehiculoId));
    // Otro compañero pudo revisarlo mientras tanto
    try {
      const ya = await ref.get();
      if (ya.exists) { toast(`Ese vehículo ya lo revisó ${ya.data().revisadoPorNombre || 'otro compañero'} hoy`, 'warn', 6000); verRevision({ id: ya.id, ...ya.data() }); return; }
    } catch {}
    const r = {
      fecha, vehiculoId: st.vehiculoId, vehiculo: st.vehiculo,
      puntos: st.puntos.map(p => ({ nombre: p.nombre, ok: p.ok })),
      comentarios: st.comentarios.trim(),
      herramientas: st.herramientas.map(h => ({ nombre: h.nombre, cantidad: h.cantidad ? +h.cantidad : null, ok: h.ok })),
      revisadoPor: session.uid, revisadoPorNombre: session.displayName || '',
      revisadaEn: Date.now(),
    };
    ref.set(r).catch(err => toast('No se pudo guardar la revisión: ' + (err.code === 'permission-denied' ? 'ese vehículo ya se revisó hoy o falta el permiso' : err.message), 'error', 7000));
    try { localStorage.removeItem(BORRADOR); } catch {}
    const fallas = fallasRevision(r);
    toast(fallas.length ? `Revisión guardada. ${fallas.length} en "No": la oficina lo verá.` : 'Revisión guardada. Ya puedes iniciar la jornada.', fallas.length ? 'warn' : 'ok', 5000);
    cerrarHojaRevision();
    onGuardada?.({ id: ref.id, ...r });
  };
}
