/**
 * js/views/revision_moto.js
 * Checklist de motocicleta de Factibilidades (inspección preoperacional),
 * antes de salir. Es la hoja de papel "Checklist de motocicleta":
 *   1 Motocicleta   placa (lista de la oficina, o "Otra"; sin marca ni modelo) y kilometraje;
 *                   el conductor es quien la llena y la hora se pone al guardar
 *   2 Inspección    20 elementos con OK / No OK (con comentario si es No OK)
 *   3 EPP           7 elementos con Sí / No (con observación si es No)
 *                   Los que dicen "(si aplica)" y "Otros" tienen además "No aplica" (ok: 'na').
 *   4 Observaciones generales (opcional)
 *   5 Resultado     apta / requiere mantenimiento / no apta
 *   6 Firma del conductor (en la pantalla)
 * Una por técnico al día: factibilidades_revisiones/{fecha}_{uid}. Nada viene
 * marcado; no se guarda mientras falte algo (igual que las otras revisiones).
 * Mientras se llena se guarda un borrador en el teléfono. "No apta" no bloquea:
 * se registra y la oficina lo ve en rojo.
 *
 * Exporta: abrirRevisionMoto({ session, cfg, onGuardada }), htmlRevisionMoto(r),
 *          verRevisionMoto(r) (el técnico ve el de hoy y su PDF)
 */
import { db } from '../firebase.js';
import { toast, escapeHtml } from '../ui.js';
import { mejorarSelects } from '../selector.js';
import { abrirPad } from '../firma_pad.js';
import { leerUltimoKm, validarKm, textoUltimo, datosKm, refKm } from '../kilometraje.js';
import { buscarEnLista } from '../flota.js';
import { claveDia, fechaLarga, fechaTexto, horaTexto, fallasRevision } from '../mantenimiento_comun.js';
import { AREAS_REVISION, RESULTADOS_MOTO, resultadoMoto, idRevisionTecnico, admiteNoAplica } from '../revision_vehiculo.js';

const ID = 'fb-hoja-moto';
const BORRADOR = 'fb_moto_borrador';
const COL = AREAS_REVISION.Factibilidades.col;
const esc = v => escapeHtml(v == null ? '' : String(v));
const svg = (d, n = 16) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const ICO = {
  cerrar: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check:  '<polyline points="20 6 9 17 4 12"/>',
  firma:  '<path d="M3 17c3-4 5-9 7-9s-1 9 2 9 3-5 5-5 2 3 4 3"/><line x1="3" y1="21" x2="21" y2="21"/>',
  doc:    '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
};
const ICO_SI = '<polyline points="20 6 9 17 4 12"/>', ICO_NO = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
const idPlaca = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '') || 'SIN-PLACA';

function cerrar() { document.getElementById(ID)?.remove(); }

function hoja(titulo, sub) {
  cerrar();
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sheet-backdrop open';
  el.innerHTML = `
    <div class="sheet" style="max-height:94vh">
      <div class="sheet-handle"></div>
      <div class="sheet-title" style="display:flex;align-items:center;gap:10px">
        <div style="flex:1;min-width:0"><div>${titulo}</div>
          <div style="font-size:12px;font-weight:500;color:var(--text-3);margin-top:2px">${sub}</div></div>
        <button class="mn-icono" id="mt-x" aria-label="Cerrar">${svg(ICO.cerrar, 18)}</button>
      </div>
      <div class="sheet-body" id="mt-cuerpo"></div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrar(); });
  el.querySelector('#mt-x').onclick = cerrar;
  return el.querySelector('#mt-cuerpo');
}

// Bloque numerado (mismo diseño que las otras revisiones)
const bloque = (n, titulo, cuerpo, meta = '', id = '') => `
  <div class="mn-bloque"${id ? ` id="${id}"` : ''}>
    <div class="mn-bloque-cab"><span class="mn-num">${n}</span><div class="mn-bloque-tit">${titulo}</div>${meta ? `<span class="mn-bloque-meta">${meta}</span>` : ''}</div>
    ${cuerpo}
  </div>`;

/** HTML de solo lectura de un checklist de moto (oficina). */
export function htmlRevisionMoto(r) {
  const res = resultadoMoto(r.resultado);
  const est = (ok, si, no) => ok === true ? `<span class="mn-ck-est si">${si}</span>` : ok === false ? `<span class="mn-ck-est no">${no}</span>` : ok === 'na' ? '<span class="mn-ck-est na">No aplica</span>' : '<span class="mn-ck-est">—</span>';
  const fila = (x, si, no, nota) => `<div class="mn-ck ${x.ok === true ? 'si' : x.ok === false ? 'no' : ''}" style="flex-wrap:wrap">
      <div class="mn-ck-txt">${esc(x.nombre)}</div>${est(x.ok, si, no)}
      ${x[nota] ? `<div class="mt-nota">${esc(x[nota])}</div>` : ''}</div>`;
  const fallas = fallasRevision(r);
  return `
    <div class="mn-bloque">
      <div class="mn-fila"><span>Placa</span><b>${esc(r.placa)}</b></div>
      ${r.modelo ? `<div class="mn-fila"><span>Modelo</span><b>${esc(r.modelo)}</b></div>` : ''}
      <div class="mn-fila"><span>Kilometraje</span><b>${r.kilometraje != null ? esc(Number(r.kilometraje).toLocaleString('es-SV')) + ' km' : '—'}${r.kilometraje != null && r.kmAnterior != null ? ` <span style="font-weight:500;color:var(--text-3)">(+${esc(Number(r.kilometraje - r.kmAnterior).toLocaleString('es-SV'))})</span>` : ''}</b></div>
      <div class="mn-fila"><span>Conductor</span><b>${esc(r.revisadoPorNombre)}</b></div>
      <div class="mn-fila"><span>Fecha y hora</span><b>${esc(fechaTexto(r.fecha))}${r.revisadaEn ? ' · ' + esc(horaTexto(r.revisadaEn)) : ''}</b></div>
    </div>
    ${res ? `<div class="mt-resultado ${res.cls}">${esc(res.txt)}</div>` : ''}
    ${fallas.length ? `<div class="mn-fallas"><b>${fallas.length} en "No":</b> ${fallas.map(esc).join(', ')}</div>` : ''}
    ${bloque(1, 'Inspección de la motocicleta', (r.puntos || []).map(p => fila(p, 'OK', 'No OK', 'comentario')).join(''))}
    ${bloque(2, 'EPP · Equipo de protección personal', (r.epp || []).map(p => fila(p, 'Sí', 'No', 'observacion')).join(''))}
    ${bloque(3, 'Observaciones generales', `<div style="white-space:pre-wrap;font-size:13.5px;color:#f1f5f9">${esc(r.observaciones) || '<span style="color:var(--text-4)">Sin observaciones</span>'}</div>`)}
    ${bloque(4, 'Firma del conductor', r.firma ? `<img class="mt-firma-img" src="${esc(r.firma)}" alt="Firma"/>` : '<span style="color:var(--text-4);font-size:13px">Sin firma</span>')}`;
}

/** Ver el checklist ya hecho (el técnico): todo y el formato en PDF. */
export function verRevisionMoto(r) {
  const c = hoja('Checklist de motocicleta', esc(fechaLarga(r.fecha)));
  c.innerHTML = `<button class="btn-action outline" id="mt-pdf" style="margin:0 0 14px">${svg(ICO.doc, 16)}Ver formato (PDF)</button>${htmlRevisionMoto(r)}`;
  c.querySelector('#mt-pdf').onclick = async () => {
    // La pestaña de la vista previa se abre en el mismo toque (si no, el teléfono la bloquea)
    const ventana = /Android/i.test(navigator.userAgent || '') ? null : (() => { try { return window.open('', '_blank'); } catch { return null; } })();
    try { await (await import('../mantenimiento_pdf.js')).descargarRevisionPdf(r, { abrir: true, ventana }); }
    catch (err) { try { ventana?.close(); } catch {} toast('No se pudo armar el PDF: ' + err.message, 'error', 7000); }
  };
}

/** Llenar el checklist de la moto de hoy. onGuardada(revision) al guardar. */
export function abrirRevisionMoto({ session, cfg, onGuardada }) {
  const fecha = claveDia();
  let b = null;
  try { b = JSON.parse(localStorage.getItem(BORRADOR) || 'null'); } catch {}
  if (!b || b.fecha !== fecha || b.uid !== session.uid) b = null;
  const st = {
    motoId: b?.motoId || '', placa: b?.placa || '', otra: !!b?.otra, kilometraje: b?.kilometraje || '',
    puntos: cfg.puntosMoto.map(n => { const x = b?.puntos?.find(y => y.nombre === n); return { nombre: n, ok: x?.ok ?? null, comentario: x?.comentario || '' }; }),
    epp: cfg.epp.map(n => { const x = b?.epp?.find(y => y.nombre === n); return { nombre: n, ok: x?.ok ?? null, observacion: x?.observacion || '' }; }),
    observaciones: b?.observaciones || '', resultado: b?.resultado || '', firma: b?.firma || '',
  };
  const guardarBorrador = () => { try { localStorage.setItem(BORRADOR, JSON.stringify({ fecha, uid: session.uid, ...st })); } catch {} };
  const c = hoja('Checklist de motocicleta', `${esc(fechaLarga(fecha))} · antes de salir`);

  // Fila con OK / No OK (o Sí / No) y, si es "No", el campo para explicar
  const clase = ok => ok === true ? 'si' : ok === false ? 'no' : ok === 'na' ? 'na' : '';
  const fila = (k, i, x, si, no, nota, ph) => `<div class="mn-ck ${clase(x.ok)}${admiteNoAplica(x.nombre) ? ' con-na' : ''}" style="flex-wrap:wrap">
      <div class="mn-ck-txt">${esc(x.nombre)}</div>
      <div class="mn-seg mn-sn-par" data-k="${k}" data-i="${i}">
        <button type="button" class="mn-sn si ${x.ok === true ? 'on' : ''}" data-v="1">${svg(ICO_SI, 13)}${si}</button>
        <button type="button" class="mn-sn no ${x.ok === false ? 'on' : ''}" data-v="0">${svg(ICO_NO, 13)}${no}</button>
        ${admiteNoAplica(x.nombre) ? `<button type="button" class="mn-sn na ${x.ok === 'na' ? 'on' : ''}" data-v="na">No aplica</button>` : ''}</div>
      <input class="form-input mt-com" data-nota="${k}" data-i="${i}" placeholder="${ph}" value="${esc(x[nota])}" style="${x.ok === false ? '' : 'display:none'}"/>
    </div>`;
  c.innerHTML = `
    ${bloque(1, 'Motocicleta', `
      <select class="form-input" id="mt-moto" data-titulo="Motocicleta (placa)">
        <option value="">Elige tu moto…</option>
        ${cfg.motos.map(m => `<option value="${esc(m.id)}" ${!st.otra && m.id === st.motoId ? 'selected' : ''}>${esc(m.nombre)}</option>`).join('')}
        <option value="__otra" ${st.otra ? 'selected' : ''}>Otra (escribirla)</option>
      </select>
      <div id="mt-otra" style="display:${st.otra ? 'flex' : 'none'};gap:8px;margin-top:8px">
        <input class="form-input" id="mt-placa" placeholder="Placa" value="${st.otra ? esc(st.placa) : ''}" style="flex:1"/>
      </div>
      <div class="mn-nota" id="mt-placa-igual" style="margin-top:6px;display:none"></div>
      ${!cfg.motos.length ? '<div class="mn-nota">La oficina todavía no ha cargado las motos: escríbela con "Otra".</div>' : ''}
      <input class="form-input" id="mt-km" type="number" inputmode="numeric" min="0" placeholder="Kilometraje" value="${esc(st.kilometraje)}" style="margin-top:8px"/>
      <div class="mn-nota" id="mt-km-ult" style="margin-top:6px"></div>
      <div class="mn-nota" style="margin-top:8px">Conductor: <b>${esc(session.displayName || '')}</b>. La hora se anota al guardar.</div>`, '', 'mt-b-moto')}
    ${bloque(2, 'Inspección de la motocicleta', st.puntos.map((p, i) => fila('p', i, p, 'OK', 'No OK', 'comentario', '¿Qué tiene? (comentario)')).join(''), '<span id="mt-n-p"></span>', 'mt-b-p')}
    ${bloque(3, 'EPP · Equipo de protección', st.epp.map((p, i) => fila('e', i, p, 'Sí', 'No', 'observacion', 'Observación')).join(''), '<span id="mt-n-e"></span>', 'mt-b-e')}
    ${bloque(4, 'Observaciones generales', `<textarea class="form-input" id="mt-obs" rows="2" placeholder="Algo que la oficina deba saber (opcional)">${esc(st.observaciones)}</textarea>`)}
    ${bloque(5, 'Resultado general', `<div class="mt-res">${RESULTADOS_MOTO.map(x => `<button type="button" class="${x.cls} ${st.resultado === x.k ? 'on' : ''}" data-res="${x.k}"><span class="mt-res-pt"></span>${esc(x.txt)}</button>`).join('')}</div>`, '', 'mt-b-res')}
    ${bloque(6, 'Firma del conductor', '<div id="mt-firma"></div>', '', 'mt-b-firma')}
    <div class="mn-pie">
      <div class="mn-progreso" id="mt-prog"><span id="mt-prog-txt"></span><div class="mn-progreso-bar"><i id="mt-prog-bar"></i></div></div>
      <button class="btn-primary full" id="mt-guardar">${svg(ICO.check, 16)}<span style="margin-left:6px">Guardar checklist</span></button>
    </div>`;
  mejorarSelects(c);

  const pintarFirma = () => {
    const f = c.querySelector('#mt-firma');
    f.innerHTML = st.firma
      ? `<img class="mt-firma-img" src="${esc(st.firma)}" alt="Firma"/><button type="button" class="btn-action outline" id="mt-firmar" style="margin-top:8px;height:38px;font-size:12px">Volver a firmar</button>`
      : `<button type="button" class="btn-action fb" id="mt-firmar">${svg(ICO.firma, 16)}Firmar</button>`;
    f.querySelector('#mt-firmar').onclick = () => abrirPad(session.displayName || 'Conductor', img => { st.firma = img; guardarBorrador(); pintarFirma(); contar(); });
  };

  // Cuántos van (por bloque y en total)
  const contar = () => {
    const np = st.puntos.filter(p => p.ok !== null).length, ne = st.epp.filter(p => p.ok !== null).length;
    const motoLista = !!st.placa && st.kilometraje !== '';
    const tot = st.puntos.length + st.epp.length + 3;
    const hechos = np + ne + (motoLista ? 1 : 0) + (st.resultado ? 1 : 0) + (st.firma ? 1 : 0);
    c.querySelector('#mt-n-p').textContent = `${np} de ${st.puntos.length}`;
    c.querySelector('#mt-n-e').textContent = `${ne} de ${st.epp.length}`;
    c.querySelector('#mt-b-moto').classList.toggle('listo', motoLista);
    c.querySelector('#mt-b-p').classList.toggle('listo', np === st.puntos.length);
    c.querySelector('#mt-b-e').classList.toggle('listo', ne === st.epp.length);
    c.querySelector('#mt-b-res').classList.toggle('listo', !!st.resultado);
    c.querySelector('#mt-b-firma').classList.toggle('listo', !!st.firma);
    c.querySelector('#mt-prog-txt').textContent = `Listo ${hechos} de ${tot}`;
    c.querySelector('#mt-prog-bar').style.width = `${tot ? Math.round(hechos * 100 / tot) : 0}%`;
    c.querySelector('#mt-prog').classList.toggle('completo', hechos === tot);
  };

  const sel = c.querySelector('#mt-moto'), otra = c.querySelector('#mt-otra');
  const placa = c.querySelector('#mt-placa');
  // Último kilometraje de la moto elegida (el de hoy no puede ser menor)
  let ultDe = '', ultCarga = null, ultTimer = null;
  const cargarUltimo = () => {
    const id = st.motoId, txt = c.querySelector('#mt-km-ult');
    if (!id) { ultDe = ''; ultCarga = null; txt.textContent = ''; return Promise.resolve(null); }
    if (ultDe === id && ultCarga) return ultCarga;
    ultDe = id; txt.textContent = 'Buscando el último kilometraje…';
    ultCarga = leerUltimoKm(id).then(u => { if (ultDe === id) txt.textContent = textoUltimo(u); return u; });
    return ultCarga;
  };
  // Escrita con "Otra": si es una de la lista (aunque lleve otros espacios o
  // guiones), se guarda como esa para no partir su kilometraje en dos.
  const igual = c.querySelector('#mt-placa-igual');
  const dePlaca = () => {
    const txt = placa.value.trim(), m = txt ? buscarEnLista(cfg.motos, txt) : null;
    st.placa = m ? m.placa : txt;
    st.motoId = m ? m.id : txt ? idPlaca(txt) : '';
    igual.textContent = m ? `Es la ${m.nombre} de la lista: se guarda como esa.` : '';
    igual.style.display = m ? '' : 'none';
  };
  sel.onchange = () => {
    st.otra = sel.value === '__otra';
    otra.style.display = st.otra ? 'flex' : 'none';
    const m = cfg.motos.find(x => x.id === sel.value);
    if (m) { st.motoId = m.id; st.placa = m.placa; }
    else if (st.otra) { dePlaca(); placa.focus(); }
    else { st.motoId = ''; st.placa = ''; }
    if (!st.otra) igual.style.display = 'none';
    guardarBorrador(); contar(); cargarUltimo();
  };
  const alEscribir = () => {
    dePlaca(); guardarBorrador(); contar();
    clearTimeout(ultTimer); ultTimer = setTimeout(cargarUltimo, 600);   // espera a que termine de escribir
  };
  placa.oninput = alEscribir;
  c.querySelector('#mt-km').oninput = e => { st.kilometraje = e.target.value.replace(/[^\d]/g, ''); guardarBorrador(); contar(); };
  c.querySelectorAll('.mn-sn-par').forEach(par => par.querySelectorAll('.mn-sn').forEach(btn => btn.onclick = () => {
    const lista = par.dataset.k === 'p' ? st.puntos : st.epp;
    const ok = btn.dataset.v === 'na' ? 'na' : btn.dataset.v === '1';
    lista[+par.dataset.i].ok = ok;
    par.querySelectorAll('.mn-sn').forEach(x => x.classList.toggle('on', x === btn));
    const f = par.closest('.mn-ck');
    f.classList.remove('falta', 'si', 'no', 'na');
    f.classList.add(clase(ok));
    const com = f.querySelector('.mt-com');
    com.style.display = ok === false ? '' : 'none';
    guardarBorrador(); contar();
  }));
  c.querySelectorAll('.mt-com').forEach(inp => inp.oninput = () => {
    const x = (inp.dataset.nota === 'p' ? st.puntos : st.epp)[+inp.dataset.i];
    x[inp.dataset.nota === 'p' ? 'comentario' : 'observacion'] = inp.value;
    guardarBorrador();
  });
  c.querySelector('#mt-obs').oninput = e => { st.observaciones = e.target.value; guardarBorrador(); };
  c.querySelectorAll('[data-res]').forEach(btn => btn.onclick = () => {
    st.resultado = btn.dataset.res;
    c.querySelectorAll('[data-res]').forEach(x => x.classList.toggle('on', x === btn));
    guardarBorrador(); contar();
  });
  pintarFirma(); contar(); cargarUltimo();

  c.querySelector('#mt-guardar').onclick = async () => {
    const ir = el => el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (!st.placa) { toast('Elige tu moto', 'warn'); ir(c.querySelector('#mt-b-moto')); return; }
    const ultimo = await cargarUltimo();
    const vk = validarKm(st.kilometraje, ultimo);
    if (vk.error) { toast(vk.error, 'warn', 7000); ir(c.querySelector('#mt-km')); return; }
    if (vk.confirmar && !window.confirm(vk.confirmar)) { ir(c.querySelector('#mt-km')); return; }
    const faltan = [];
    c.querySelectorAll('.mn-sn-par').forEach(par => {
      const x = (par.dataset.k === 'p' ? st.puntos : st.epp)[+par.dataset.i];
      if (x.ok === null) { faltan.push(par.closest('.mn-ck')); par.closest('.mn-ck').classList.add('falta'); }
    });
    if (faltan.length) { toast(`Faltan ${faltan.length} por marcar`, 'warn'); ir(faltan[0]); return; }
    if (!st.resultado) { toast('Elige el resultado general', 'warn'); ir(c.querySelector('#mt-b-res')); return; }
    if (!st.firma) { toast('Falta tu firma', 'warn'); ir(c.querySelector('#mt-b-firma')); return; }

    const ref = db.collection(COL).doc(idRevisionTecnico(fecha, session.uid));
    // Pudo llenarlo ya desde otro teléfono
    try {
      const ya = await ref.get();
      if (ya.exists) {
        toast('Ya habías llenado el checklist de hoy', 'warn', 6000);
        try { localStorage.removeItem(BORRADOR); } catch {}
        cerrar();
        onGuardada?.({ id: ya.id, ...ya.data() });
        return;
      }
    } catch {}
    const r = {
      area: 'Factibilidades', fecha,
      motoId: st.motoId, placa: st.placa, kilometraje: +st.kilometraje,
      kmAnterior: ultimo && ultimo.km != null ? ultimo.km : null,
      vehiculoId: st.motoId, vehiculo: st.placa,   // como las otras revisiones (oficina y nombre del PDF)
      puntos: st.puntos.map(p => ({ nombre: p.nombre, ok: p.ok, comentario: p.ok === false ? p.comentario.trim() : '' })),
      epp: st.epp.map(p => ({ nombre: p.nombre, ok: p.ok, observacion: p.ok === false ? p.observacion.trim() : '' })),
      observaciones: st.observaciones.trim(), resultado: st.resultado, firma: st.firma,
      revisadoPor: session.uid, revisadoPorNombre: session.displayName || '',
      revisadaEn: Date.now(),
    };
    // El checklist y el último kilometraje de la moto, juntos (si uno no pasa, no se guarda ninguno)
    const lote = db.batch();
    lote.set(ref, r);
    lote.set(refKm(st.motoId), datosKm({ area: 'Factibilidades', vehiculoId: st.motoId, vehiculo: st.placa, km: r.kilometraje, fecha, revisionId: ref.id, session }));
    lote.commit().catch(err => toast('No se pudo guardar el checklist: ' + (err.code === 'permission-denied' ? 'el kilometraje es menor al último registrado, ya lo llenaste hoy o falta el permiso' : err.message), 'error', 9000));
    try { localStorage.removeItem(BORRADOR); } catch {}
    const res = resultadoMoto(r.resultado), fallas = fallasRevision(r);
    toast(r.resultado === 'apta' && !fallas.length ? 'Checklist guardado. Ya puedes ver tus órdenes.'
      : `Checklist guardado (${res.txt}${fallas.length ? `, ${fallas.length} en "No"` : ''}): la oficina lo verá.`, r.resultado === 'apta' && !fallas.length ? 'ok' : 'warn', 6000);
    cerrar();
    onGuardada?.({ id: ref.id, ...r });
  };
}
