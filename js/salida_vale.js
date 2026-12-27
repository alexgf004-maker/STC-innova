/**
 * js/salida_vale.js
 * Nueva salida de bodega como un vale: quién recibe, vehículo y materiales en
 * una sola pantalla. En PC el catálogo queda al lado; en el teléfono sube desde
 * abajo. Solo dibuja y llena `hdr` y `sel`; validar stock y guardar sigue en
 * js/views/bodega.js (handleDespacho).
 *
 * abrirVale(o) -> { error(texto), ocupado(si), cerrar(), abrirSeries(itemId) }
 *   o.campana     nombre visible          o.esCampana  va a aceptación del técnico
 *   o.area        área de los técnicos de esta campaña (para "Parejas de hoy")
 *   o.hdr         { responsable, pareja, usuarioResp, placa, fechaSol, fechaEnt }
 *   o.sel         [{ itemId, name, unit, cantidad, requiereSerial, seriales }]
 *   o.items       materiales de la campaña   o.disponible(id) lo que se puede entregar
 *   o.tecnicos, o.buscarTecnico(nombre), o.placas
 *   o.cargarSeries(id) -> Promise<[]>   o.seriesDe(id) -> [] | null (sin cargar)
 *   o.enviar(), o.alCerrar()
 */
import { escapeHtml } from './ui.js';
import { abrirHoja, cerrarHoja } from './hoja.js';
import { dibujo } from './devolucion.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const ico = (d, n = 20, w = 2.1) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const X = '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>';
const MAS = ico('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 18, 2.6);
const MENOS = ico('<line x1="5" y1="12" x2="19" y2="12"/>', 18, 2.6);
const LUPA = ico('<circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.6" y2="16.6"/>', 18);
const PERSONA = ico('<circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1"/>');
const CARRO = ico('<path d="M3 16V8a2 2 0 012-2h9v10M14 9h4l3 4v3h-2"/><circle cx="7.5" cy="17" r="2"/><circle cx="16.5" cy="17" r="2"/>');
const CAMBIAR = ico('<path d="M7 4L3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7"/>', 18);
const norm = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const ini = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase() || '?';
const avs = (...n) => `<span class="sv-avs">${n.filter(Boolean).map(x => `<i>${esc(ini(x))}</i>`).join('')}</span>`;
const AREA_TXT = { CAMBIOS: 'Cambios', Caracterizacion: 'Caracterización', Reclamos: 'Reclamos SIGET', AMI: 'AMI', Factibilidades: 'Factibilidades', Mantenimiento: 'Mantenimiento' };
const nSeries = n => n === 1 ? '1 serie' : `${n} series`;
const hoy = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// Series de forma natural (por el número)
const ordenar = arr => arr.slice().sort((a, b) => {
  const na = parseInt(String(a).replace(/\D/g, ''), 10), nb = parseInt(String(b).replace(/\D/g, ''), 10);
  return !isNaN(na) && !isNaN(nb) && na !== nb ? na - nb : String(a).localeCompare(String(b));
});
// Una serie a partir de lo escrito; acepta los últimos números ("087" halla "12345087")
function resolverSerie(texto, disponibles, marcadas) {
  const t = String(texto || '').trim();
  if (!t) return { error: 'vacio' };
  const exacta = disponibles.find(x => String(x) === t);
  if (exacta) return { serial: exacta };
  const cand = disponibles.filter(x => String(x).includes(t));
  if (cand.length === 1) return { serial: cand[0] };
  if (cand.length > 1) return { error: `Hay ${cand.length} series con ${t}. Escribe más números.` };
  if (marcadas.some(x => String(x).includes(t))) return { error: `La serie ${t} ya está marcada.` };
  return { error: `La serie ${t} no está disponible en bodega.` };
}

export function abrirVale(o) {
  const { hdr, sel } = o;
  let filtro = '', ocupado = false;
  // Lo pedido en una solicitud puede ya no estar en el catálogo: igual debe verse y poder quitarse
  const catalogo = () => [...o.items, ...sel.filter(s => !o.items.some(i => i.id === s.itemId)).map(s => ({ id: s.itemId, name: s.name, unit: s.unit, requiereSerial: s.requiereSerial }))];
  const elegido = id => sel.find(s => s.itemId === id);
  const disp = id => Math.max(0, o.disponible(id));
  const recibeOk = () => !!hdr.responsable && (!o.esCampana || !!o.buscarTecnico(hdr.responsable));

  const ov = document.createElement('div');
  ov.id = 'salida-vale';
  ov.className = 'sv aura-pant';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Nueva salida');
  ov.innerHTML = `
    <div class="sv-col">
      <div class="dv-cab"><button type="button" class="dv-b" data-atras aria-label="Volver">${ico('<polyline points="15 18 9 12 15 6"/>')}</button><div><b>Nueva salida</b><span>Bodega</span></div></div>
      <div class="sv-dos">
        <div class="sv-izq">
          <div class="sv-scroll"><div class="sv-papel"></div></div>
          <div class="sv-pie"><div class="dv-err" role="alert"></div><button type="button" class="hj-btn" id="sv-enviar"></button></div>
        </div>
        <div class="sv-telon" data-cerrar-mat></div>
        <div class="sv-mat">
          <div class="sheet-handle"></div>
          <div class="hj-cab"><div><div class="hj-tit">Agregar material</div><div class="hj-sub">${esc(o.campana)}</div></div><button type="button" class="hj-x" data-cerrar-mat aria-label="Cerrar">${ico(X, 17, 2.2)}</button></div>
          <label class="dv-busca">${LUPA}<input id="sv-buscar" placeholder="Buscar material o código" autocomplete="off" aria-label="Buscar material o código"/></label>
          <div class="sv-lista"></div>
          <div class="sv-mat-pie"><button type="button" class="hj-btn" data-cerrar-mat id="sv-listo"></button></div>
        </div>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const $ = s => ov.querySelector(s);
  const lista = $('.sv-lista');
  const error = t => { $('.sv-pie .dv-err').textContent = t || ''; };

  // ── Lo que falta de un material (null = completo) ──
  function pendiente(s) {
    const d = disp(s.itemId);
    if (!s.cantidad) return 'Escribe cuántos entregas';
    if (s.cantidad > d) return d ? `Solo hay ${d} disponibles` : 'No hay disponible';
    if (!s.requiereSerial) return null;
    const n = s.seriales.length, f = s.cantidad - n;
    if (!f) return null;
    return f < 0 ? `Sobran ${nSeries(-f)}` : !n ? (f === 1 ? 'Elige la serie' : `Elige las ${f} series`) : `Faltan ${nSeries(f)}`;
  }

  // ── El vale ──
  function pintarVale() {
    const tec = o.buscarTecnico(hdr.responsable), fecha = hdr.fechaEnt === hoy() ? 'hoy' : hdr.fechaEnt ? hdr.fechaEnt.split('-').reverse().join('/') : 'sin fecha';
    const sub = !hdr.responsable ? '' : !recibeOk() ? '<span class="sv-aviso">No está en la app. Elige a otro.</span>' : hdr.pareja ? `Recibe, con ${esc(hdr.pareja)}` : 'Recibe sin acompañante';
    $('.sv-papel').innerHTML = `
      <div class="sv-top"><div><div class="tb-lbl">Vale de salida</div><div class="sv-tit">${esc(o.campana)}</div><small>Entrega ${esc(fecha)}${hdr.usuarioResp ? ` · Responsable: ${esc(hdr.usuarioResp)}` : ''}</small></div><button type="button" class="sv-lk" data-mas-datos>Más datos</button></div>
      <hr>
      <button type="button" class="sv-fila" data-quien>${hdr.responsable ? avs(hdr.responsable, hdr.pareja) : `<span class="dv-ic">${PERSONA}</span>`}<span class="dv-tx"><b>${hdr.responsable ? esc(tec?.displayName || hdr.responsable) : '¿Quién recibe?'}</b><small>${sub || 'Uno solo o una pareja'}</small></span><em>${hdr.responsable ? 'Cambiar' : 'Elegir'}</em></button>
      <button type="button" class="sv-fila" data-carro><span class="dv-ic">${CARRO}</span><span class="dv-tx"><b>${hdr.placa ? esc(hdr.placa) : 'Vehículo'}</b><small>${hdr.placa ? 'Vehículo' : 'Opcional'}</small></span><em>${hdr.placa ? 'Cambiar' : 'Elegir'}</em></button>
      <hr>
      ${sel.map(s => { const f = pendiente(s); return `<button type="button" class="sv-it" data-it="${esc(s.itemId)}"><span><b>${esc(s.name)}</b><small>${f ? `<span class="sv-aviso">${esc(f)}</span>` : s.requiereSerial ? nSeries(s.seriales.length) : esc(s.unit || 'unidades')}</small></span><u></u><strong>${s.cantidad || 0}</strong></button>`; }).join('') || '<div class="sv-nada">Todavía no hay materiales en este vale.</div>'}
      <button type="button" class="sv-add" data-abrir-mat>${MAS}Agregar material</button>`;
    pintarBoton();
  }

  // El botón dice qué sigue; al tocarlo lleva justo ahí
  function siguiente() {
    if (!recibeOk()) return ['Elegir quién recibe', () => abrirQuien()];
    if (!sel.length) return ['Agregar materiales', () => abrirMat()];
    const f = sel.find(s => pendiente(s));
    if (f) {
      const deSerie = f.requiereSerial && f.cantidad && f.cantidad <= disp(f.itemId);
      return [deSerie ? 'Elegir las series' : 'Revisar cantidades', () => deSerie ? abrirSeries(f.itemId) : abrirMat(f.itemId)];
    }
    return [o.esCampana ? 'Enviar para aceptación' : 'Registrar salida', null];
  }
  function pintarBoton() {
    const b = $('#sv-enviar');
    b.disabled = ocupado;
    if (ocupado) b.innerHTML = '<div class="spinner"></div>'; else b.textContent = siguiente()[0];
    $('#sv-listo').textContent = !sel.length ? 'Listo' : sel.length === 1 ? 'Listo, 1 material' : `Listo, ${sel.length} materiales`;
  }

  // ── Catálogo ──
  function detalle(m) {
    const s = elegido(m.id), d = disp(m.id), f = s && pendiente(s), nada = !s && !d;
    return f ? (s.requiereSerial && s.cantidad && s.cantidad <= d ? `<button type="button" class="sv-aviso sv-ser" data-ser="${esc(m.id)}">${esc(f)}</button>` : `<span class="sv-aviso">${esc(f)}</span>`)
      : s?.requiereSerial ? `<button type="button" class="sv-ser bien" data-ser="${esc(m.id)}">${nSeries(s.seriales.length)}, ver</button>`
      : nada ? (m.stock > 0 ? 'Todo está reservado' : 'Agotado') : `Hay ${d} ${esc(m.unit || 'unidades')}`;
  }
  function fila(m) {
    const s = elegido(m.id), d = disp(m.id), nada = !s && !d;
    return `<div class="dv-fila ${s ? 'on' : ''} ${nada ? 'sv-off' : ''}" data-id="${esc(m.id)}"><span class="dv-ic">${dibujo(m.name)}</span><div class="dv-tx"><b>${esc(m.name || '—')}</b><small>${detalle(m)}</small></div><div class="dv-ct">${
      s ? `<button type="button" class="dv-bt" data-menos aria-label="Quitar uno">${MENOS}</button><input class="dv-num" data-num inputmode="numeric" maxlength="5" value="${s.cantidad || ''}" aria-label="Cantidad de ${esc(m.name)}"/><button type="button" class="dv-bt si" data-mas aria-label="Agregar uno" ${s.cantidad >= d ? 'disabled' : ''}>${MAS}</button>`
        : nada ? '' : `<button type="button" class="dv-bt" data-mas aria-label="Agregar ${esc(m.name)}">${MAS}</button>`}</div></div>`;
  }
  function pintarLista() {
    const q = norm(filtro);
    const ver = catalogo().filter(m => !q || norm(m.name).includes(q) || String(m.sapCode || '').toLowerCase().includes(q) || String(m.axCode || '').toLowerCase().includes(q))
      .sort((a, b) => (disp(a.id) > 0 || elegido(a.id) ? 0 : 1) - (disp(b.id) > 0 || elegido(b.id) ? 0 : 1));
    lista.innerHTML = ver.length ? `<div class="dv-caja">${ver.map(fila).join('')}</div>` : `<div class="dv-vacio">${q ? 'Ningún material con ese nombre o código.' : 'No hay materiales en esta campaña.'}</div>`;
  }
  function refrescar(id) {
    const m = catalogo().find(x => x.id === id), el = [...lista.querySelectorAll('.dv-fila')].find(x => x.dataset.id === id);
    if (el) { if (m) el.outerHTML = fila(m); else el.remove(); }
    error(''); pintarVale();
  }
  function abrirMat(id) {
    ov.classList.add('con-mat');
    if (id) { filtro = ''; $('#sv-buscar').value = ''; pintarLista(); const el = [...lista.querySelectorAll('.dv-fila')].find(x => x.dataset.id === id); el?.scrollIntoView({ block: 'center' }); el?.classList.add('sv-luz'); }
  }
  const cerrarMat = () => ov.classList.remove('con-mat');

  function cambiar(id, cantidad) {
    const i = sel.findIndex(s => s.itemId === id);
    if (i >= 0) { if (cantidad < 1) sel.splice(i, 1); else sel[i].cantidad = cantidad; }
    else {
      const m = o.items.find(x => x.id === id);
      if (!m || !disp(id)) return;
      sel.push({ itemId: m.id, name: m.name, unit: m.unit, stock: m.stock, sapCode: m.sapCode, axCode: m.axCode, cantidad, requiereSerial: m.requiereSerial, modoSerial: 'individual', seriales: [], serialInicio: '', serialFin: '' });
      if (m.requiereSerial) o.cargarSeries(m.id);   // adelantar: se necesitan para elegirlas
    }
    refrescar(id);
  }

  // ── Quién recibe y quién acompaña ──
  function abrirQuien() {
    let quien = { recibe: hdr.responsable, acompana: hdr.pareja }, foco = 'recibe';
    const deHoy = {};
    o.tecnicos.forEach(t => { const a = t.asignacionActual; if (a?.area === o.area && a.destino) (deHoy[a.destino] = deHoy[a.destino] || []).push(t.displayName); });
    const parejas = Object.entries(deHoy).filter(([, p]) => p.length === 2).sort((a, b) => a[0].localeCompare(b[0], 'es', { numeric: true }));
    const gente = o.tecnicos.slice().sort((a, b) => (a.asignacionActual?.area === o.area ? 0 : 1) - (b.asignacionActual?.area === o.area ? 0 : 1));
    const hoja = abrirHoja('sv-quien', {
      etiqueta: 'Vale de salida', titulo: '¿Quién recibe?',
      cuerpo: `<div class="sv-puestos"></div><label class="dv-busca">${LUPA}<input id="sv-gente" placeholder="Buscar a cualquier técnico" autocomplete="off" aria-label="Buscar a cualquier técnico"/></label><div class="sv-gente"></div>`,
      pie: '<button type="button" class="hj-btn" id="sv-quien-ok">Listo</button>',
    });
    hoja.classList.add('sobre');
    const h = s => hoja.querySelector(s), igual = (a, b) => !!a && norm(a) === norm(b);
    function pintar() {
      const puesto = (k, t, vacio) => `<div class="sv-puesto ${foco === k ? 'on' : ''}"><button type="button" data-foco="${k}"><small>${t}</small><b class="${quien[k] ? '' : 'no'}">${quien[k] ? esc(quien[k]) : vacio}</b></button>${quien[k] ? `<button type="button" class="sv-quita" data-quita="${k}" aria-label="Quitar a ${esc(quien[k])}">${ico(X, 14, 2.6)}</button>` : ''}</div>`;
      h('.sv-puestos').innerHTML = puesto('recibe', 'Recibe', 'Elige a alguien') + `<button type="button" class="sv-gira" data-gira aria-label="Intercambiar" ${quien.recibe && quien.acompana ? '' : 'disabled'}>${CAMBIAR}</button>` + puesto('acompana', 'Lo acompaña', 'Nadie');
      const q = norm(h('#sv-gente').value);
      const fg = t => { const a = t.asignacionActual, on = igual(t.displayName, quien.recibe) || igual(t.displayName, quien.acompana); return `<button type="button" class="sv-fila g ${on ? 'on' : ''}" data-persona="${esc(t.displayName)}">${avs(t.displayName)}<span class="dv-tx"><b>${esc(t.displayName)}</b><small>${a?.area ? esc([AREA_TXT[a.area] || a.area, a.destino].filter(Boolean).join(', ')) : 'Sin área hoy'}</small></span></button>`; };
      const ver = gente.filter(t => t.displayName && (!q || norm(t.displayName).includes(q) || norm(t.username).includes(q)));
      const texto = h('#sv-gente').value.trim();
      const libre = texto && !gente.some(t => igual(t.displayName, texto)) && (foco === 'acompana' || !o.esCampana) ? `<button type="button" class="sv-fila g libre" data-persona="${esc(texto)}">${avs(texto)}<span class="dv-tx"><b>Usar “${esc(texto)}”</b><small>No está en la app; solo queda anotado</small></span></button>` : '';
      h('.sv-gente').innerHTML = (!q && parejas.length ? `<div class="tb-lbl">Parejas de hoy</div>${parejas.map(([d, [a, b]]) => `<button type="button" class="sv-fila g ${(igual(a, quien.recibe) && igual(b, quien.acompana)) || (igual(b, quien.recibe) && igual(a, quien.acompana)) ? 'on' : ''}" data-par="${esc(JSON.stringify([a, b]))}">${avs(a, b)}<span class="dv-tx"><b>${esc(d)}</b><small>${esc(a)} y ${esc(b)}</small></span></button>`).join('')}` : '')
        + (q ? '' : '<div class="tb-lbl">Todos los técnicos</div>') + ver.map(fg).join('') + libre + (!ver.length && !libre ? `<div class="dv-vacio">${gente.length ? 'No hay ningún técnico con ese nombre. Quien recibe debe estar en la app para que le llegue el aviso.' : 'No se pudieron cargar los técnicos. Revisa tu señal y vuelve a abrir Bodega.'}</div>` : '');
      h('#sv-quien-ok').disabled = !quien.recibe;
    }
    hoja.addEventListener('click', e => {
      const t = s => e.target.closest(s); let b;
      if ((b = t('[data-foco]'))) foco = b.dataset.foco;
      else if ((b = t('[data-quita]'))) { foco = b.dataset.quita; quien[foco] = ''; }
      else if (t('[data-gira]')) quien = { recibe: quien.acompana, acompana: quien.recibe };
      else if ((b = t('[data-par]'))) { const [r, a] = JSON.parse(b.dataset.par); quien = { recibe: r, acompana: a }; foco = 'recibe'; h('.sheet-body').scrollTop = 0; }
      else if ((b = t('[data-persona]'))) {
        const otro = foco === 'recibe' ? 'acompana' : 'recibe', n = b.dataset.persona;
        if (igual(quien[otro], n)) quien[otro] = '';   // la misma persona no va en los dos puestos
        quien[foco] = n; h('#sv-gente').value = '';
        if (!quien.recibe) foco = 'recibe'; else if (!quien.acompana) foco = 'acompana';
        h('.sheet-body').scrollTop = 0;
      } else if (t('#sv-quien-ok')) { hdr.responsable = quien.recibe; hdr.pareja = quien.acompana; cerrarHoja('sv-quien'); error(''); return pintarVale(); }
      else return;
      pintar();
    });
    h('#sv-gente').addEventListener('input', pintar);
    pintar();
  }

  // ── Vehículo ──
  function abrirCarro() {
    let placa = hdr.placa || '', otra = !!placa && !o.placas.includes(placa);
    const hoja = abrirHoja('sv-carro', { etiqueta: 'Vale de salida', titulo: '¿En qué vehículo?', sub: 'Opcional', cuerpo: '<div class="sv-placas"></div><input class="form-input" id="sv-otra" maxlength="20" placeholder="Escribe la placa" autocomplete="off" hidden/>', pie: '<button type="button" class="hj-btn" id="sv-carro-ok">Listo</button>' });
    hoja.classList.add('sobre');
    const h = s => hoja.querySelector(s), inp = h('#sv-otra');
    inp.value = otra ? placa : '';
    const pintar = () => { h('.sv-placas').innerHTML = [...o.placas.map(p => [p, p, !otra && p === placa]), ['', 'Otra', otra]].map(([v, t, on]) => `<button type="button" data-placa="${esc(v)}" class="${on ? 'on' : ''}" aria-pressed="${on}">${esc(t)}</button>`).join(''); inp.hidden = !otra; };
    h('.sv-placas').onclick = e => { const b = e.target.closest('[data-placa]'); if (!b) return; const p = b.dataset.placa; if (!p) { otra = !otra; placa = ''; } else { placa = !otra && placa === p ? '' : p; otra = false; } pintar(); if (otra) inp.focus(); };
    h('#sv-carro-ok').onclick = () => { hdr.placa = otra ? inp.value.trim() : placa; cerrarHoja('sv-carro'); pintarVale(); };
    pintar();
  }

  // ── Fecha y responsable ──
  function abrirMasDatos() {
    const hoja = abrirHoja('sv-datos', { etiqueta: 'Vale de salida', titulo: 'Más datos',
      cuerpo: `<label class="sv-campo"><span>Fecha de entrega</span><input class="form-input" type="date" id="sv-fent" value="${esc(hdr.fechaEnt)}"/></label>${o.esCampana ? `<label class="sv-campo"><span>Usuario responsable (opcional)</span><input class="form-input" id="sv-uresp" maxlength="80" autocomplete="off" value="${esc(hdr.usuarioResp)}" placeholder="Nombre del usuario asignado"/></label>` : `<label class="sv-campo"><span>Fecha de solicitud</span><input class="form-input" type="date" id="sv-fsol" value="${esc(hdr.fechaSol)}"/></label>`}`,
      pie: '<button type="button" class="hj-btn" id="sv-datos-ok">Listo</button>' });
    hoja.classList.add('sobre');
    const h = s => hoja.querySelector(s);
    h('#sv-datos-ok').onclick = () => { hdr.fechaEnt = h('#sv-fent').value || hoy(); if (h('#sv-fsol')) hdr.fechaSol = h('#sv-fsol').value; if (h('#sv-uresp')) hdr.usuarioResp = h('#sv-uresp').value.trim(); cerrarHoja('sv-datos'); pintarVale(); };
  }

  // ── Series de un material ──
  function abrirSeries(id) {
    const s = elegido(id);
    if (!s) return;
    let marcadas = s.seriales.slice(), modo = 'rango', cargando = !o.seriesDe(id);
    const hoja = abrirHoja('sv-series', { etiqueta: 'Series que entregas', titulo: s.name,
      cuerpo: `<div class="sv-van"></div>
        <div class="dv-modos"><button type="button" data-via="rango">Seguidas</button><button type="button" data-via="una">Una por una</button></div>
        <div data-p="rango"><div class="dv-dos igual"><input class="form-input" id="sv-de" inputmode="numeric" placeholder="De la…" autocomplete="off"/><input class="form-input" id="sv-a" inputmode="numeric" placeholder="…a la" autocomplete="off"/></div></div>
        <div data-p="una"><input class="form-input" id="sv-una" inputmode="numeric" placeholder="Serie o sus últimos números" autocomplete="off"/></div>
        <div class="sv-dosb"><button type="button" class="hj-btn dos" id="sv-ag">Agregar</button><button type="button" class="hj-btn dos" id="sv-prim"></button></div>
        <div class="dv-msg" role="status"></div><div class="dv-chips"></div>`,
      pie: '<button type="button" class="hj-btn" id="sv-ser-ok">Listo</button>' });
    hoja.classList.add('sobre');
    const h = x => hoja.querySelector(x);
    const msg = (t, mal) => { h('.dv-msg').textContent = t; h('.dv-msg').className = 'dv-msg ' + (mal ? 'hj-mal' : 'hj-bien'); };
    const libres = () => ordenar(o.seriesDe(id) || []).filter(x => !marcadas.includes(x));
    function pintar() {
      const hay = o.seriesDe(id), n = marcadas.length, ok = n === s.cantidad;
      h('.sv-van').innerHTML = `<b class="${ok ? 'hj-bien' : ''}">${n} de ${s.cantidad}</b><span>${!hay ? (cargando ? 'Cargando series…' : 'No se pudieron cargar. Revisa tu señal.') : hay.length < s.cantidad ? `Solo hay ${nSeries(hay.length)} en bodega` : ok ? 'Completo' : n > s.cantidad ? `Sobran ${n - s.cantidad}` : `${nSeries(hay.length)} en bodega`}</span>`;
      const f = s.cantidad - n, p = h('#sv-prim');
      p.hidden = !n && !(hay && hay.length); p.dataset.a = n && f <= 0 ? 'quitar' : 'tomar';
      p.textContent = n && f <= 0 ? 'Quitar todas' : f === 1 ? 'Tomar la siguiente' : n ? `Tomar las ${f} que siguen` : `Tomar las primeras ${f}`;
      h('.dv-chips').innerHTML = marcadas.map((x, i) => `<button type="button" data-i="${i}" aria-label="Quitar ${esc(x)}">${esc(x)}${ico(X, 12, 2.8)}</button>`).join('');
      hoja.querySelectorAll('[data-via]').forEach(b => b.classList.toggle('on', b.dataset.via === modo));
      hoja.querySelectorAll('[data-p]').forEach(d => d.hidden = d.dataset.p !== modo);
    }
    function agregar() {
      if (!o.seriesDe(id)) { msg(cargando ? 'Todavía se están cargando las series.' : 'No se pudieron cargar las series. Cierra y vuelve a abrir.', true); return false; }
      const lib = libres();
      if (modo === 'una') {
        const r = resolverSerie(h('#sv-una').value, lib, marcadas);
        if (r.error) { msg(r.error === 'vacio' ? 'Escribe el número de serie.' : r.error, true); return false; }
        marcadas = ordenar([...marcadas, r.serial]); h('#sv-una').value = ''; msg(`Se agregó la ${r.serial}.`);
      } else {
        const a = resolverSerie(h('#sv-de').value, lib, marcadas), b = resolverSerie(h('#sv-a').value, lib, marcadas);
        if (a.error || b.error) { const e = a.error || b.error; msg(e === 'vacio' ? 'Escribe la primera y la última serie.' : e, true); return false; }
        const [i, j] = [lib.indexOf(a.serial), lib.indexOf(b.serial)].sort((x, y) => x - y), tramo = lib.slice(i, j + 1);
        marcadas = ordenar([...marcadas, ...tramo]); h('#sv-de').value = h('#sv-a').value = '';
        msg(tramo.length === 1 ? `Se agregó la ${tramo[0]}.` : `Se agregaron ${tramo.length}, de la ${tramo[0]} a la ${tramo[tramo.length - 1]}.`);
      }
      pintar(); return true;
    }
    hoja.addEventListener('click', e => {
      const t = x => e.target.closest(x); let b;
      if ((b = t('[data-via]'))) { modo = b.dataset.via; msg(''); pintar(); }
      else if (t('#sv-ag')) agregar();
      else if ((b = t('#sv-prim'))) { if (b.dataset.a === 'quitar') marcadas = []; else marcadas = ordenar([...marcadas, ...libres().slice(0, s.cantidad - marcadas.length)]); msg(''); pintar(); }
      else if ((b = t('[data-i]'))) { marcadas.splice(+b.dataset.i, 1); msg(''); pintar(); }
      else if (t('#sv-ser-ok')) {
        const escrito = [...hoja.querySelectorAll('[data-p]:not([hidden]) input')].some(i => i.value.trim());
        if (escrito && !agregar()) return;   // dejó algo escrito sin tocar Agregar
        s.seriales = marcadas; cerrarHoja('sv-series'); refrescar(id);
      }
    });
    hoja.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('#sv-a, #sv-una')) { e.preventDefault(); agregar(); } });
    pintar();
    if (!o.seriesDe(id)) o.cargarSeries(id).then(() => { cargando = false; if (hoja.isConnected) pintar(); });
  }

  function cerrar() {
    ['sv-quien', 'sv-carro', 'sv-datos', 'sv-series'].forEach(cerrarHoja);
    document.removeEventListener('click', alNavegar, true);
    ov.remove();
  }
  // En PC el menú sigue a la vista: ir a otra pantalla cierra el vale
  function alNavegar(e) { if (e.target.closest?.('#navbar [data-tab]')) cerrar(); }
  document.addEventListener('click', alNavegar, true);

  ov.addEventListener('click', e => {
    if (ocupado) return;
    const t = s => e.target.closest(s); let b;
    if (t('[data-atras]')) { cerrar(); return o.alCerrar?.(); }
    if (t('[data-cerrar-mat]')) return cerrarMat();
    if (t('[data-abrir-mat]')) return abrirMat();
    if (t('[data-quien]')) return abrirQuien();
    if (t('[data-carro]')) return abrirCarro();
    if (t('[data-mas-datos]')) return abrirMasDatos();
    if ((b = t('[data-ser]'))) return abrirSeries(b.dataset.ser);
    if ((b = t('[data-it]'))) { const s = elegido(b.dataset.it); return s.requiereSerial && s.cantidad <= disp(s.itemId) ? abrirSeries(s.itemId) : abrirMat(s.itemId); }
    if (t('#sv-enviar')) { error(''); const [, ir] = siguiente(); return ir ? ir() : o.enviar(); }
    const id = t('.dv-fila')?.dataset.id, s = id && elegido(id);
    if (t('[data-mas]')) { if (!s || s.cantidad < disp(id)) cambiar(id, (s?.cantidad || 0) + 1); }
    else if (t('[data-menos]')) cambiar(id, (s?.cantidad || 0) - 1);
  });
  lista.addEventListener('input', e => {
    if (!e.target.matches('[data-num]')) return;
    const id = e.target.closest('.dv-fila').dataset.id, s = elegido(id);
    if (!s) return;
    e.target.value = e.target.value.replace(/\D/g, '');
    s.cantidad = parseInt(e.target.value, 10) || 0;
    e.target.closest('.dv-fila').querySelector('small').innerHTML = detalle(catalogo().find(x => x.id === id));
    error(''); pintarVale();
  });
  lista.addEventListener('change', e => { if (e.target.matches('[data-num]')) refrescar(e.target.closest('.dv-fila').dataset.id); });
  lista.addEventListener('focusin', e => { if (e.target.matches('[data-num]')) e.target.select(); });
  $('#sv-buscar').addEventListener('input', e => { filtro = e.target.value; pintarLista(); });

  sel.filter(s => s.requiereSerial).forEach(s => o.cargarSeries(s.itemId));
  pintarVale(); pintarLista();
  return { cerrar, abrirSeries, error(t) { error(t); pintarVale(); pintarLista(); }, ocupado(si) { ocupado = si; pintarBoton(); } };
}
