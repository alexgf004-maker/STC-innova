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
 * También la usa Cambio de Medidores (js/revision_vehiculo.js) con otro
 * `destino`: su colección, una por pareja al día y sus herramientas.
 *
 * Exporta: abrirRevision({ session, cfg, revisionesHoy, onGuardada, destino }),
 *          verRevision(r), htmlRevision(r), cerrarHojaRevision()
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { mejorarSelects } from '../selector.js';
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
      ${r.pareja ? `<div class="mn-fila"><span>Pareja</span><b>${esc(r.pareja)}</b></div>` : ''}
      <div class="mn-fila"><span>Revisado por</span><b>${esc(r.revisadoPorNombre)}${r.revisadaEn ? ' · ' + esc(horaTexto(r.revisadaEn)) : ''}</b></div>
    </div>
    ${fallas.length ? `<div class="mn-fallas"><b>${fallas.length} punto${fallas.length !== 1 ? 's' : ''} en "No":</b> ${fallas.map(esc).join(', ')}</div>` : '<div class="mn-firmado" style="margin:0 0 12px">Todo en "Sí".</div>'}
    ${bloque(1, 'Revisión de vehículo', (r.puntos || []).map(p => fila(p)).join(''))}
    ${bloque(2, 'Comentarios', `<div style="white-space:pre-wrap;font-size:13.5px;color:#f1f5f9">${esc(r.comentarios) || '<span style="color:var(--text-4)">Sin comentarios</span>'}</div>`)}
    ${bloque(3, 'Equipos y herramientas', (r.herramientas || []).map(h => fila(h, true)).join(''))}`;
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
export function abrirRevision({ session, cfg, revisionesHoy = [], onGuardada, destino = null }) {
  const fecha = claveDia();
  // Dónde se guarda: por defecto Mantenimiento (una por vehículo al día)
  const d = destino || {
    col: COL_REVISIONES, porVehiculo: true, extra: {}, clave: 'mant',
    idDoc: st => idRevision(fecha, st.vehiculoId), listo: 'Ya puedes iniciar la jornada.',
  };
  const BORR = d.clave === 'mant' ? BORRADOR : `${BORRADOR}_${d.clave}`;
  let b = null;
  try { b = JSON.parse(localStorage.getItem(BORR) || 'null'); } catch {}
  if (!b || b.fecha !== fecha) b = null;
  const st = {
    vehiculoId: b?.vehiculoId || '', vehiculo: b?.vehiculo || '',
    puntos: cfg.puntosVehiculo.map(n => ({ nombre: n, ok: b?.puntos?.find(x => x.nombre === n)?.ok ?? null })),
    herramientas: cfg.herramientas.map(n => { const x = b?.herramientas?.find(y => y.nombre === n); return { nombre: n, cantidad: x?.cantidad || '', ok: x?.ok ?? null }; }),
    comentarios: b?.comentarios || '',
  };
  const guardarBorrador = () => { try { localStorage.setItem(BORR, JSON.stringify({ fecha, ...st })); } catch {} };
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
      ${!cfg.vehiculos.length ? '<div class="mn-nota">La oficina todavía no ha cargado los vehículos: escríbelo con "Otro".</div>' : ''}
      <div id="mnr-ya"></div>`, '', 'mnr-b-veh')}
    <div id="mnr-form">
      ${bloque(2, 'Revisión de vehículo', st.puntos.map((p, i) => `<div class="mn-ck ${estado(p.ok)}"><div class="mn-ck-txt">${esc(p.nombre)}</div>${sn('p', i, p.ok)}</div>`).join(''), '<span id="mnr-n-p"></span>', 'mnr-b-p')}
      ${bloque(3, 'Comentarios', `<textarea class="form-input" id="mnr-com" rows="2" placeholder="Algo que la oficina deba saber del vehículo (opcional)" style="resize:vertical">${esc(st.comentarios)}</textarea>`)}
      ${bloque(4, 'Equipos y herramientas', `<div class="mn-nota" style="margin:-6px 0 10px">Marca cada una. La cantidad es opcional.</div>`
        + st.herramientas.map((h, i) => `<div class="mn-ck ${estado(h.ok)}">
          <div class="mn-ck-txt">${esc(h.nombre)}</div>
          <input class="form-input mn-cant-in" type="number" inputmode="numeric" min="0" data-cant="${i}" value="${esc(h.cantidad)}" placeholder="Cant."/>
          ${sn('h', i, h.ok)}</div>`).join(''), '<span id="mnr-n-h"></span>', 'mnr-b-h')}
      <div class="mn-pie">
        <div class="mn-progreso" id="mnr-prog"><span id="mnr-prog-txt"></span><div class="mn-progreso-bar"><i id="mnr-prog-bar"></i></div></div>
        <button class="btn-primary full" id="mnr-guardar">${svg(ICO.check, 16)}<span style="margin-left:6px">Guardar revisión</span></button>
      </div>
    </div>`;

  mejorarSelects(c);

  // Cuántos van marcados (por bloque y en total)
  const contar = () => {
    const np = st.puntos.filter(p => p.ok !== null).length, nh = st.herramientas.filter(h => h.ok !== null).length;
    const tot = st.puntos.length + st.herramientas.length, hechos = np + nh;
    c.querySelector('#mnr-n-p').textContent = `${np} de ${st.puntos.length}`;
    c.querySelector('#mnr-n-h').textContent = `${nh} de ${st.herramientas.length}`;
    c.querySelector('#mnr-b-p').classList.toggle('listo', np === st.puntos.length);
    c.querySelector('#mnr-b-h').classList.toggle('listo', nh === st.herramientas.length);
    c.querySelector('#mnr-b-veh').classList.toggle('listo', !!st.vehiculoId);
    c.querySelector('#mnr-prog-txt').textContent = `Marcados ${hechos} de ${tot}`;
    c.querySelector('#mnr-prog-bar').style.width = `${tot ? Math.round(hechos * 100 / tot) : 0}%`;
    c.querySelector('#mnr-prog').classList.toggle('completo', hechos === tot);
  };

  const veh = c.querySelector('#mnr-veh'), otro = c.querySelector('#mnr-veh-otro');
  const revisarYa = () => {
    const r = st.vehiculoId && yaHecha(st.vehiculoId);
    c.querySelector('#mnr-ya').innerHTML = r
      ? `<div class="mn-firmado" style="margin-top:10px">${svg(ICO.check, 18)}<div><b>Este vehículo ya se revisó hoy</b><div style="font-size:12px;opacity:.85">Lo revisó ${esc(r.revisadoPorNombre)} a las ${esc(horaTexto(r.revisadaEn))}. No hace falta repetirla.</div>
          <button type="button" class="btn-action outline" id="mnr-ver" style="margin-top:8px;height:34px;font-size:12px">Ver la revisión</button></div></div>` : '';
    c.querySelector('#mnr-form').style.display = r ? 'none' : '';
    c.querySelector('#mnr-ver')?.addEventListener('click', () => verRevision(r));
    contar();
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
    const faltan = [];
    c.querySelectorAll('.mn-sn-par').forEach(par => {
      const x = (par.dataset.k === 'p' ? st.puntos : st.herramientas)[+par.dataset.i];
      if (x.ok === null) { faltan.push(par.closest('.mn-ck')); par.closest('.mn-ck').classList.add('falta'); }
    });
    if (faltan.length) {
      toast(`Faltan ${faltan.length} por marcar (Sí o No)`, 'warn');
      faltan[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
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
    ref.set(r).catch(err => toast('No se pudo guardar la revisión: ' + (err.code === 'permission-denied' ? 'ese vehículo ya se revisó hoy o falta el permiso' : err.message), 'error', 7000));
    try { localStorage.removeItem(BORR); } catch {}
    const fallas = fallasRevision(r);
    toast(fallas.length ? `Revisión guardada. ${fallas.length} en "No": la oficina lo verá.` : `Revisión guardada. ${d.listo}`, fallas.length ? 'warn' : 'ok', 5000);
    cerrarHojaRevision();
    onGuardada?.({ id: ref.id, ...r });
  };
}
