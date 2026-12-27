/**
 * js/devolucion.js
 * Devolver material (lado técnico): lista con más y menos. Lo que tiene serie
 * abre una ventana para agregar las series por caja, por rango o una por una.
 * Guarda en `devoluciones_pendientes` con estado 'pendiente'; bodega la revisa
 * y es ahí donde suma al inventario. No suma a bodega aquí.
 */
import { db } from './firebase.js';
import { toast, escapeHtml, guardarConEspera } from './ui.js';
import { abrirHoja, cerrarHoja, CHECK_HOJA } from './hoja.js';
import { areaVisible } from './areas_ocultas.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const CAMPANAS = { CAMBIOS: 'Cambio de medidores', Caracterizacion: 'Caracterización', ReclamosSIGET: 'Reclamos SIGET', AMI: 'AMI' };
const CAMP_DE_AREA = { CAMBIOS: 'CAMBIOS', Caracterizacion: 'Caracterizacion', Reclamos: 'ReclamosSIGET', AMI: 'AMI' };

const ico = (d, n = 20, w = 2.1) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
const MAS = ico('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 18, 2.6);
const MENOS = ico('<line x1="5" y1="12" x2="19" y2="12"/>', 18, 2.6);
const DER = ico('<polyline points="9 18 15 12 9 6"/>', 18, 2.4);
const LAPIZ = ico('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>', 17);
// Dibujo según el nombre del material (solo ayuda a ubicarlo; si no se reconoce, una caja)
const DIBUJOS = [
  [/medidor|cl ?\d{3}/, '<rect x="4" y="3" width="16" height="18" rx="3"/><circle cx="12" cy="10" r="4"/><path d="M12 10l2-2M8 17.5h8"/>'],
  [/tornillo|perno|tuerca|ancla|grapa/, '<circle cx="12" cy="12" r="3.2"/><path d="M12 2l8.7 5v10L12 22l-8.7-5V7z"/>'],
  [/cable|alambre|acometida|conductor/, '<path d="M4 7c5-4 8 4 4 6s-1 8 4 6 3-9 8-9"/>'],
  [/sello|marchamo|candado|precinto/, '<rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 018 0v4"/>'],
  [/conector|enchufe|terminal|empalme/, '<path d="M9 2v6M15 2v6M6 8h12v4a6 6 0 01-12 0zM12 18v4"/>'],
];
const CAJA = '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>';
export const dibujo = n => { const t = String(n || '').toLowerCase(); return ico((DIBUJOS.find(([r]) => r.test(t)) || [0, CAJA])[1]); };

// Series consecutivas por rango
function expandirRango(ini, fin) {
  const a = String(ini || '').trim(), b = String(fin || '').trim();
  if (!a || !b) return [];
  const na = parseInt(a.replace(/\D/g, ''), 10), nb = parseInt(b.replace(/\D/g, ''), 10);
  if (isNaN(na) || isNaN(nb) || nb < na || nb - na > 5000) return [];
  const pref = a.replace(/\d+$/, ''), dig = a.replace(/\D/g, '').length;
  const out = []; for (let n = na; n <= nb; n++) out.push(pref + String(n).padStart(dig, '0'));
  return out;
}
// Caja: desde + cantidad, quitando las que faltan
function expandirCaja(desde, cant, faltan) {
  const ini = String(desde || '').trim(), c = parseInt(cant, 10);
  if (!ini || !c || c <= 0 || c > 1000) return { error: 'Escribe la primera serie y cuántas trae la caja.' };
  const nIni = parseInt(ini.replace(/\D/g, ''), 10);
  if (isNaN(nIni)) return { error: 'La primera serie debe tener números.' };
  const pref = ini.replace(/\d+$/, ''), dig = ini.replace(/\D/g, '').length;
  const todos = []; for (let k = 0; k < c; k++) todos.push(pref + String(nIni + k).padStart(dig, '0'));
  const setT = new Set(todos), falt = [], noEnc = [];
  String(faltan || '').split(/[\s,;]+/).map(t => t.trim()).filter(Boolean).forEach(t => {
    const limpio = t.replace(/\D/g, ''); if (!limpio) return;
    let s = null;
    if (setT.has(t)) s = t;
    else if (setT.has(pref + limpio)) s = pref + limpio;
    else { const nT = parseInt(limpio, 10); s = todos.find(x => parseInt(x.replace(/\D/g, ''), 10) === nT) || null; }
    if (s) falt.push(s); else noEnc.push(t);
  });
  if (noEnc.length) return { error: `No caen en la caja: ${noEnc.join(', ')}` };
  const setF = new Set(falt);
  return { seriales: todos.filter(x => !setF.has(x)) };
}

export function abrirDevolucion() {
  const session = JSON.parse(localStorage.getItem('innova_session') || '{}');
  const miArea = session.asignacionActual?.area;
  document.getElementById('devolucion')?.remove();
  let campana = CAMP_DE_AREA[miArea] || null, materiales = [], filtro = '', pedido = 0, enviando = false;
  const sel = {};   // itemId -> { item, cantidad, seriales }

  const ov = document.createElement('div');
  ov.id = 'devolucion';
  ov.className = 'dv aura-pant';
  ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'Devolver material');
  ov.innerHTML = `
    <div class="dv-col">
      <div class="dv-cab"><button type="button" class="dv-b" data-atras aria-label="Volver">${ico('<polyline points="15 18 9 12 15 6"/>')}</button><div><b>Devolver material</b><span>Bodega lo revisa y lo recibe</span></div></div>
      <div class="dv-cuerpo">
        <button type="button" class="dv-camp" data-camp></button>
        <label class="dv-busca" hidden>${ico('<circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.6" y2="16.6"/>', 18)}<input id="dv-buscar" placeholder="Buscar material" autocomplete="off" aria-label="Buscar material"/></label>
        <div class="dv-lista"></div>
      </div>
      <div class="dv-pie">
        <label class="dv-nota">${LAPIZ}<input id="dv-nota" maxlength="300" placeholder="Agregar una nota" autocomplete="off" aria-label="Nota para bodega (opcional)"/></label>
        <div class="dv-err" role="alert"></div>
        <button type="button" class="hj-btn" id="dv-enviar" disabled></button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  const $ = s => ov.querySelector(s);
  const lista = $('.dv-lista');

  const numero = s => s.item.requiereSerial ? s.seriales.length : s.cantidad;
  const error = t => { $('.dv-err').textContent = t || ''; };

  function pie() {
    const n = Object.keys(sel).length, b = $('#dv-enviar');
    b.disabled = !n || enviando;
    b.textContent = enviando ? 'Enviando…' : !n ? 'Elige qué devuelves' : n === 1 ? 'Devolver 1 material' : `Devolver ${n} materiales`;
  }
  function pintarCampana() {
    $('[data-camp]').innerHTML = `<span><small class="tb-lbl">Campaña</small><b>${campana ? esc(CAMPANAS[campana]) : 'Elige de cuál es el material'}</b></span><em>${campana ? 'Cambiar' : 'Elegir'}</em>`;
  }

  // Lado derecho de una fila: más/menos, o las series
  function control(m) {
    const s = sel[m.id];
    if (m.requiereSerial) return `${s ? `<b class="dv-n">${s.seriales.length}</b>` : ''}<button type="button" class="dv-bt" data-series="${esc(m.id)}" aria-label="Agregar series de ${esc(m.name)}">${s ? DER : MAS}</button>`;
    if (!s) return `<button type="button" class="dv-bt" data-mas="${esc(m.id)}" aria-label="Agregar ${esc(m.name)}">${MAS}</button>`;
    return `<button type="button" class="dv-bt" data-menos="${esc(m.id)}" aria-label="Quitar uno">${MENOS}</button>
      <input class="dv-num" data-num="${esc(m.id)}" inputmode="numeric" maxlength="5" value="${s.cantidad || ''}" aria-label="Cantidad de ${esc(m.name)}"/>
      <button type="button" class="dv-bt si" data-mas="${esc(m.id)}" aria-label="Agregar uno">${MAS}</button>`;
  }
  const detalle = m => {
    const s = sel[m.id];
    if (!m.requiereSerial) return esc(m.unit || 'unidades');
    return s ? `<u>${s.seriales.length === 1 ? '1 serie agregada' : `${s.seriales.length} series agregadas`}</u>` : 'con serie';
  };
  const fila = m => `<div class="dv-fila ${sel[m.id] ? 'on' : ''}" data-id="${esc(m.id)}"><span class="dv-ic">${dibujo(m.name)}</span><div class="dv-tx"><b>${esc(m.name || '—')}</b><small>${detalle(m)}</small></div><div class="dv-ct">${control(m)}</div></div>`;

  function pintarLista() {
    const f = filtro.trim().toLowerCase();
    const items = materiales.filter(m => String(m.name || '').toLowerCase().includes(f));
    lista.innerHTML = items.length ? `<div class="dv-caja">${items.map(fila).join('')}</div>` : `<div class="dv-vacio">${f ? 'Ningún material con ese nombre.' : 'No hay materiales en esta campaña.'}</div>`;
  }
  function pintarFila(id) {
    const m = materiales.find(x => x.id === id), el = [...lista.querySelectorAll('.dv-fila')].find(x => x.dataset.id === id);
    if (m && el) el.outerHTML = fila(m);
    error(''); pie();
  }

  async function cargar() {
    pintarCampana(); error(''); pie();
    $('.dv-busca').hidden = true;
    if (!campana) { lista.innerHTML = ''; return; }
    const mio = ++pedido;
    lista.innerHTML = '<div class="dv-vacio">Cargando materiales…</div>';
    try {
      const snap = await db.collection('kardex').doc('inventario').collection('items').where('area', '==', campana).get();
      if (mio !== pedido) return;   // ya eligió otra campaña
      materiales = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      $('.dv-busca').hidden = !materiales.length;
      pintarLista();
    } catch (e) {
      if (mio !== pedido) return;
      console.error('[devolucion]', e);
      lista.innerHTML = '<div class="dv-vacio">No se pudieron cargar los materiales. Revisa tu señal.<button type="button" class="hj-btn dos" data-reintentar>Intentar de nuevo</button></div>';
    }
  }

  function elegirCampana() {
    const ops = Object.keys(CAMPANAS).filter(k => k !== 'AMI' || areaVisible('AMI') || miArea === 'AMI');
    const hoja = abrirHoja('dv-campana', {
      etiqueta: 'Devolver material', titulo: '¿De qué campaña es?', sub: Object.keys(sel).length ? 'Si la cambias se borra lo que llevas marcado.' : '',
      cuerpo: `<div class="dv-ops">${ops.map(k => `<button type="button" class="dv-op ${k === campana ? 'on' : ''}" data-k="${k}"><b>${CAMPANAS[k]}</b><i>${CHECK_HOJA}</i></button>`).join('')}</div>`,
    });
    hoja.classList.add('sobre');
    hoja.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
      cerrarHoja('dv-campana');
      if (b.dataset.k === campana) return;
      campana = b.dataset.k; materiales = []; filtro = ''; $('#dv-buscar').value = '';
      Object.keys(sel).forEach(id => delete sel[id]);
      cargar();
    });
  }

  function abrirSeries(id) {
    const m = materiales.find(x => x.id === id);
    if (!m) return;
    const series = [...(sel[id]?.seriales || [])];
    let modo = 'caja';
    const hoja = abrirHoja('dv-series', {
      etiqueta: 'Series que devuelves', titulo: m.name || 'Material',
      cuerpo: `
        <div class="dv-modos">${[['caja', 'Caja'], ['rango', 'Rango'], ['una', 'Una por una']].map(([k, t]) => `<button type="button" data-modo="${k}">${t}</button>`).join('')}</div>
        <div data-p="caja"><div class="dv-dos"><input class="form-input" id="dv-desde" placeholder="Primera serie" autocomplete="off"/><input class="form-input" id="dv-cant" inputmode="numeric" placeholder="Cuántas" autocomplete="off"/></div><input class="form-input" id="dv-faltan" placeholder="¿Falta alguna? Escríbela aquí" autocomplete="off"/></div>
        <div data-p="rango"><div class="dv-dos igual"><input class="form-input" id="dv-ri" placeholder="De la…" autocomplete="off"/><input class="form-input" id="dv-rf" placeholder="…a la" autocomplete="off"/></div></div>
        <div data-p="una"><textarea class="form-input hj-nota" id="dv-ind" rows="3" placeholder="Una serie por línea"></textarea></div>
        <button type="button" class="hj-btn dos" id="dv-agregar">Agregar series</button>
        <div class="dv-msg" role="status"></div>
        <div class="dv-chips"></div>`,
      pie: '<button type="button" class="hj-btn" id="dv-listo"></button>',
    });
    hoja.classList.add('sobre');
    const h = s => hoja.querySelector(s);
    const val = s => h(s).value;
    const msg = (t, mal) => { h('.dv-msg').textContent = t; h('.dv-msg').className = 'dv-msg ' + (mal ? 'hj-mal' : 'hj-bien'); };
    const ponerModo = k => { modo = k; hoja.querySelectorAll('[data-modo]').forEach(b => b.classList.toggle('on', b.dataset.modo === k)); hoja.querySelectorAll('[data-p]').forEach(d => d.hidden = d.dataset.p !== k); };
    const chips = () => {
      h('.dv-chips').innerHTML = series.map((s, i) => `<button type="button" data-i="${i}" aria-label="Quitar ${esc(s)}">${esc(s)}${ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>', 12, 2.8)}</button>`).join('');
      h('#dv-listo').textContent = !series.length ? 'Listo' : series.length === 1 ? 'Listo, 1 serie' : `Listo, ${series.length} series`;
    };
    // Devuelve false si lo escrito no sirve
    const agregar = () => {
      let nuevas;
      if (modo === 'caja') {
        const r = expandirCaja(val('#dv-desde'), val('#dv-cant'), val('#dv-faltan'));
        if (r.error) { msg(r.error, true); return false; }
        nuevas = r.seriales;
      } else if (modo === 'rango') {
        nuevas = expandirRango(val('#dv-ri'), val('#dv-rf'));
        if (!nuevas.length) { msg('Revisa el rango: la segunda serie debe ser mayor.', true); return false; }
      } else {
        nuevas = val('#dv-ind').split('\n').map(s => s.trim()).filter(Boolean);
        if (!nuevas.length) { msg('Escribe al menos una serie.', true); return false; }
      }
      const antes = series.length, ya = new Set(series);
      nuevas.forEach(s => { if (!ya.has(s)) { ya.add(s); series.push(s); } });
      const n = series.length - antes, rep = nuevas.length - n;
      msg(`${n === 1 ? 'Se agregó 1 serie' : `Se agregaron ${n} series`}${rep ? ` (${rep} ya ${rep === 1 ? 'estaba' : 'estaban'})` : ''}.`);
      hoja.querySelectorAll('[data-p] input, [data-p] textarea').forEach(i => { i.value = ''; });
      chips();
      return true;
    };
    hoja.querySelectorAll('[data-modo]').forEach(b => b.onclick = () => { ponerModo(b.dataset.modo); msg(''); });
    h('#dv-agregar').onclick = agregar;
    h('.dv-chips').onclick = e => { const b = e.target.closest('[data-i]'); if (b) { series.splice(+b.dataset.i, 1); msg(''); chips(); } };
    h('#dv-listo').onclick = () => {
      // Si dejó algo escrito sin tocar "Agregar", se toma en cuenta
      const escrito = [...hoja.querySelectorAll('[data-p]:not([hidden]) input, [data-p]:not([hidden]) textarea')].some(i => i.value.trim());
      if (escrito && !agregar()) return;
      if (series.length) sel[id] = { item: m, cantidad: series.length, seriales: series }; else delete sel[id];
      cerrarHoja('dv-series'); pintarFila(id);
    };
    ponerModo('caja'); chips();
  }

  async function enviar() {
    if (enviando) return;
    const items = [];
    for (const [id, s] of Object.entries(sel)) {
      const cantidad = numero(s);
      if (!cantidad) return error(`Escribe cuántos devuelves de ${s.item.name}.`);
      items.push({ itemId: id, nombre: s.item.name, unit: s.item.unit || 'unidades', requiereSerial: !!s.item.requiereSerial, cantidad, seriales: s.item.requiereSerial ? s.seriales : [] });
    }
    if (!items.length) return;
    error(''); enviando = true; pie();
    try {
      const r = await guardarConEspera(db.collection('devoluciones_pendientes').doc().set({
        estado: 'pendiente', area: campana, tecnicoUid: session.uid, tecnicoNombre: session.displayName,
        items, nota: $('#dv-nota').value.trim() || null, fecha: firebase.firestore.FieldValue.serverTimestamp(),
      }));
      ov.remove();
      if (r === 'ok') toast('Devolución enviada. Bodega la revisará.', 'ok');
    } catch (e) {
      console.error('[devolucion]', e);
      enviando = false; pie();
      error('No se pudo enviar. Intenta de nuevo.');
    }
  }

  ov.addEventListener('click', e => {
    if (enviando) return;
    const t = s => e.target.closest(s);
    let b;
    if (t('[data-atras]')) return ov.remove();
    if (t('[data-camp]')) return elegirCampana();
    if (t('[data-reintentar]')) return cargar();
    if (t('#dv-enviar')) return enviar();
    if ((b = t('[data-series]'))) return abrirSeries(b.dataset.series);
    if ((b = t('[data-mas]'))) {
      const id = b.dataset.mas;
      if (sel[id]) sel[id].cantidad = Math.min(99999, sel[id].cantidad + 1);
      else sel[id] = { item: materiales.find(x => x.id === id), cantidad: 1, seriales: [] };
      return pintarFila(id);
    }
    if ((b = t('[data-menos]'))) {
      const id = b.dataset.menos;
      if (--sel[id].cantidad < 1) delete sel[id];
      return pintarFila(id);
    }
  });
  lista.addEventListener('input', e => {
    const id = e.target.dataset.num;
    if (!id || !sel[id]) return;
    e.target.value = e.target.value.replace(/\D/g, '');
    sel[id].cantidad = parseInt(e.target.value, 10) || 0;
    error(''); pie();
  });
  lista.addEventListener('focusin', e => { if (e.target.dataset.num) e.target.select(); });
  $('#dv-buscar').addEventListener('input', e => { filtro = e.target.value; pintarLista(); });
  cargar();
}
