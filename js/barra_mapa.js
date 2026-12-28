/**
 * barra_mapa.js — Barra de abajo de los mapas (Cambios, Caracterización y
 * Factibilidades): Buscar | Filtrar | Urgentes, al alcance del pulgar.
 *   - Buscar y Filtrar abren una hoja que se baja con el dedo. La leyenda ES el
 *     filtro: cada cuadro lleva el símbolo como sale en el mapa y su cantidad.
 *     Dentro de un grupo se suman; entre grupos se cruzan (Pendientes de Pareja 1).
 *   - Urgentes: tarjetas que se pasan de lado; el mapa va a cada una y atenúa el resto.
 *
 * Cada vista pone los datos; aquí va lo visual, el estado del filtro y el escape de
 * los textos (todo lo que llega son textos crudos, sin HTML).
 *
 *   const barra = crearBarra(wrapper, {
 *     map, pos,                       // funciones: el mapa y [lat, lng] de quien lo usa (o null)
 *     controles: [elemento…],         // selector de capa (derecha) ; zoom: elemento (izquierda)
 *     gps, nueva,                     // clic de "Mi ubicación" y del botón + (opcionales)
 *     resumen: () => [fuerte, suave], // texto de arriba ; chip: elemento donde va
 *     buscar: { pista, teclado, hallar(q) => [{ id, simbolo, titulo, sub, punto, hecha, peso }], abrir(id) },
 *     filtro: { que: ['orden','órdenes'], datos(), valor(dato, grupo) => clave | [claves],
 *               grupos: () => [{ clave, titulo, items: [{ k, texto, simbolo }] }], punto(dato) },
 *     urgentes: { uno, varios, lista() => [{ id, titulo, lineas, punto, etiqueta }], ver(id) },
 *     extra: { texto, simbolo, activo(), clic() },   // tercer botón cuando no hay urgentes
 *     repintar, cerrarFicha })
 *   barra.pasa(dato) · barra.refrescar() · barra.urgente() (id enfocado o null) · barra.enUrgentes()
 *   barra.limpiar() · barra.hayFiltro() · barra.ocultar(sí/no) (al dibujar una zona) · barra.cerrar()
 */
import { escapeHtml } from './ui.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const TRAZOS = {
  lupa: '<circle cx="11" cy="11" r="7.5"/><line x1="21" y1="21" x2="16.7" y2="16.7"/>',
  filtro: '<line x1="4" y1="7" x2="20" y2="7"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="17" x2="14" y2="17"/>',
  alerta: '<path d="M10.3 3.9L1.8 18a2 2 0 001.7 3h17a2 2 0 001.7-3L13.7 3.9a2 2 0 00-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  gps: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  mas: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  ir: '<polygon points="3 11 22 2 13 21 11 13 3 11"/>',
  izq: '<polyline points="15 6 9 12 15 18"/>', der: '<polyline points="9 6 15 12 9 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  candado: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
};
const ic = (k, n = 18, w = 2) => `<svg viewBox="0 0 24 24" width="${n}" height="${n}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${TRAZOS[k]}</svg>`;

/** Símbolo como sale en el mapa: { c: color, t: '' | 'cuadro' | 'signo' | 'candado' | 'rombo' | 'hex' | 'ini', s: letra } */
export function simbolo(x) {
  if (!x) return '';
  const { c = '', t = '', s = '' } = x;
  return `<i class="bm-sim ${t}"${c && t !== 'hex' ? ` style="background:${esc(c)}"` : ''}>${t === 'candado' ? ic('candado', 11, 2.6) : /hecha/.test(t) ? ic('check', 11, 4) : t === 'signo' || t === 'ini' ? esc(s) : ''}</i>`;
}

function marcar(texto, q) {
  const t = String(texto ?? ''), i = q ? t.toLowerCase().indexOf(q.toLowerCase()) : -1;
  return i < 0 ? esc(t) : esc(t.slice(0, i)) + '<mark>' + esc(t.slice(i, i + q.length)) + '</mark>' + esc(t.slice(i + q.length));
}
const enTexto = m => (m == null ? '' : m < 995 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
const esPC = () => window.innerWidth >= 820;
const TOPE_TARJETAS = 30, TOPE_LISTA = 25;

let pedido_ = 0;
/** Abrir el mapa ya en las tarjetas de urgentes (lo usa el Inicio del técnico). */
export function pedirUrgentes() { pedido_ = Date.now(); }

export function crearBarra(wrapper, o) {
  const sel = {};          // grupo -> Set de claves elegidas
  let hoja = null;         // 'buscar' | 'filtrar' | null
  let urg = null;          // { ids, foco, total } cuando se ven las urgentes
  const vistas = new Set();

  const raiz = document.createElement('div');
  raiz.className = 'bm';
  raiz.innerHTML = `
    <div class="bm-izq"></div>
    <div class="bm-col">
      ${o.nueva ? `<button type="button" class="bm-ib nueva" title="Generar orden" aria-label="Generar orden">${ic('mas', 20, 2.4)}</button>` : ''}
      ${o.gps ? `<button type="button" class="bm-ib gps" title="Mi ubicación" aria-label="Mi ubicación">${ic('gps', 19)}</button>` : ''}
    </div>
    <div class="bm-car" hidden></div>
    <div class="bm-dk">
      <button type="button" data-b="buscar">${ic('lupa')}<span>Buscar</span></button>
      <button type="button" data-b="filtrar">${ic('filtro')}<span>Filtrar</span></button>
      <button type="button" data-b="tercero" hidden></button>
    </div>
    <div class="bm-velo"></div>
    <section class="bm-hoja" data-h="buscar" aria-label="Buscar en el mapa">
      <div class="bm-asa"><i></i></div>
      <div class="bm-campo">${ic('lupa', 19)}<input type="text" ${o.buscar.teclado ? `inputmode="${o.buscar.teclado}"` : ''} enterkeyhint="search" autocomplete="off" autocorrect="off" spellcheck="false" placeholder="${esc(o.buscar.pista)}"/><button type="button" class="bm-borrar" title="Cerrar" aria-label="Cerrar">${ic('x', 17, 2.4)}</button></div>
      <div class="bm-cuerpo"></div>
    </section>
    <section class="bm-hoja" data-h="filtrar" aria-label="Filtrar el mapa">
      <div class="bm-asa"><i></i></div>
      <div class="bm-cab"><div><b>Qué ver en el mapa</b><small></small></div><button type="button" class="bm-x" title="Cerrar" aria-label="Cerrar">${ic('x', 17, 2.4)}</button></div>
      <div class="bm-cuerpo"></div>
      <div class="bm-pie"></div>
    </section>`;
  // Antes de la ventana de la orden, para que ella quede encima
  wrapper.insertBefore(raiz, wrapper.querySelector('.mapa-panel, .crc-hoja'));
  const $ = s => raiz.querySelector(s);
  const btn = k => $(`[data-b="${k}"]`), caja = k => $(`[data-h="${k}"]`);
  (o.controles || []).forEach(e => e && $('.bm-col').appendChild(e));
  if (o.zoom) $('.bm-izq').appendChild(o.zoom);

  const metrosA = p => {
    const yo = o.pos(), m = o.map();
    try { return yo && p && m ? m.distance(yo, p) : null; } catch { return null; }
  };

  // ── Filtro ──
  const claves = (d, g) => { const v = o.filtro.valor(d, g); return Array.isArray(v) ? v : [v]; };
  const pasa = (d, menos) => Object.keys(sel).every(g => g === menos || !sel[g].size || claves(d, g).some(k => sel[g].has(k)));
  const hayFiltro = () => Object.values(sel).some(s => s.size);
  const cuantos = n => `${n} ${n === 1 ? o.filtro.que[0] : o.filtro.que[1]}`;

  function pintarFiltro() {
    const h = caja('filtrar'), cuerpo = h.querySelector('.bm-cuerpo'), y = cuerpo.scrollTop;
    const datos = o.filtro.datos(), grupos = o.filtro.grupos();
    const cuadros = grupos.map(g => {
      const total = {}, vis = {};
      datos.forEach(d => { const ok = pasa(d, g.clave); claves(d, g.clave).forEach(k => { total[k] = (total[k] || 0) + 1; if (ok) vis[k] = (vis[k] || 0) + 1; }); });
      const items = g.items.filter(i => total[i.k] || sel[g.clave]?.has(i.k));
      if (items.length < 2) return '';
      return `<div class="bm-sec">${esc(g.titulo)}</div><div class="bm-cu">${items.map(i => {
        const on = !!sel[g.clave]?.has(i.k);
        return `<button type="button" data-g="${esc(g.clave)}" data-k="${esc(i.k)}" aria-pressed="${on}" class="${on ? 'on' : ''}${vis[i.k] ? '' : ' cero'}"><b>${vis[i.k] || 0}${simbolo(i.simbolo)}</b><span>${esc(i.texto)}</span></button>`;
      }).join('')}</div>`;
    }).join('');
    cuerpo.innerHTML = cuadros || '<p class="bm-nada">Todavía no hay nada que filtrar en este mapa.</p>';
    cuerpo.scrollTop = y;
    const n = datos.filter(d => pasa(d)).length, f = hayFiltro();
    h.querySelector('small').textContent = f ? 'Toca otra vez para quitarlo' : 'Toca para dejar solo eso';
    h.querySelector('.bm-pie').innerHTML = `${f ? '<button type="button" class="bm-b" data-p="quitar">Quitar</button>' : ''}<button type="button" class="bm-b p" data-p="ver"${n ? '' : ' disabled'}>${n ? 'Ver ' + cuantos(n) : 'Nada coincide'}</button>`;
  }
  let pend = 0;
  const alFiltrar = () => {   // el mapa se redibuja en el cuadro siguiente: el toque responde al instante
    pintarFiltro(); pintarBarra();
    cancelAnimationFrame(pend);
    pend = requestAnimationFrame(() => { if (o.map()) o.repintar(); });
  };
  const limpiar = () => { Object.keys(sel).forEach(g => sel[g].clear()); };
  function encuadrar() {
    const pts = o.filtro.datos().filter(d => pasa(d)).map(o.filtro.punto).filter(Boolean), m = o.map();
    if (pts.length && m) m.fitBounds(L.latLngBounds(pts).pad(.12), { maxZoom: 16, paddingTopLeft: [0, 56], paddingBottomRight: [0, esPC() ? 70 : 150] });
  }
  caja('filtrar').addEventListener('click', e => {
    const c = e.target.closest('[data-g]'), p = e.target.closest('[data-p]');
    if (c) {
      const s = sel[c.dataset.g] ||= new Set();
      if (!s.delete(c.dataset.k)) { s.add(c.dataset.k); o.filtro.alElegir?.(c.dataset.g, c.dataset.k); }
      alFiltrar();
    } else if (p?.dataset.p === 'quitar') { limpiar(); alFiltrar(); }
    else if (p) { cerrarHoja(); encuadrar(); }
  });

  // ── Buscar ──
  const campo = caja('buscar').querySelector('input');
  function pintarBusqueda() {
    const cont = caja('buscar').querySelector('.bm-cuerpo'), q = campo.value.trim();
    if (q.length < 2) { cont.innerHTML = `<p class="bm-nada">${q ? 'Escribe un poco más.' : 'Escribe una parte del número y salen primero las que faltan por hacer.'}</p>`; return; }
    const peso = r => r.peso || 0;
    const res = o.buscar.hallar(q).map(r => ({ ...r, m: metrosA(r.punto) }))
      .sort((a, b) => peso(a) - peso(b) || (a.m ?? Infinity) - (b.m ?? Infinity));
    if (!res.length) { cont.innerHTML = `<p class="bm-nada"><b>${esc(q)}</b> no coincide con nada en el mapa.</p>`; return; }
    const seccion = (t, l) => (l.length ? `<div class="bm-sec">${t}</div>${l.slice(0, TOPE_LISTA).map(r => `
      <button type="button" class="bm-fila" data-id="${esc(r.id)}">${simbolo(r.simbolo)}<span class="g"><b>${marcar(r.titulo, q)}</b><small>${marcar(r.sub, q)}</small></span><em>${r.punto ? enTexto(r.m) : 'Sin punto'}</em></button>`).join('')}
      ${l.length > TOPE_LISTA ? `<p class="bm-nada">Hay ${l.length - TOPE_LISTA} más: escribe más del número.</p>` : ''}` : '');
    cont.innerHTML = seccion('Por hacer', res.filter(r => !r.hecha)) + seccion('Ya hechas', res.filter(r => r.hecha));
    cont.scrollTop = 0;
  }
  let tm = null;
  campo.oninput = () => { clearTimeout(tm); tm = setTimeout(pintarBusqueda, 180); };
  campo.onkeydown = e => { if (e.key === 'Enter') { clearTimeout(tm); pintarBusqueda(); campo.blur(); } else if (e.key === 'Escape') cerrarHoja(); };
  // La X borra lo escrito; con el campo vacío, cierra
  $('.bm-borrar').onclick = () => { if (campo.value) { campo.value = ''; pintarBusqueda(); campo.focus(); } else cerrarHoja(); };
  caja('buscar').addEventListener('click', e => {
    const f = e.target.closest('.bm-fila');
    if (!f) return;
    cerrarHoja(); salirUrgentes();
    o.buscar.abrir(f.dataset.id);
  });

  // ── Hojas (Buscar y Filtrar) ──
  function abrirHoja(k) {
    if (hoja === k) { cerrarHoja(); return; }
    o.cerrarFicha();
    if (hoja) caja(hoja).classList.remove('abierta');
    if (k === 'filtrar') { salirUrgentes(); pintarFiltro(); } else pintarBusqueda();
    hoja = k;
    caja(k).style.transform = '';
    raiz.classList.add('con-hoja');
    caja(k).classList.add('abierta');
    if (k === 'buscar') { campo.focus({ preventScroll: true }); campo.select(); }
    pintarBarra();
  }
  function cerrarHoja() {
    if (!hoja) return;
    campo.blur();
    caja(hoja).style.transform = '';
    caja(hoja).classList.remove('abierta');
    raiz.classList.remove('con-hoja');
    hoja = null;
    pintarBarra();
  }
  $('.bm-velo').onclick = cerrarHoja;
  $('.bm-x').onclick = cerrarHoja;
  // Bajarla con el dedo (desde la rayita o el título; la lista se desplaza normal)
  raiz.querySelectorAll('.bm-hoja').forEach(h => {
    let y0 = null, dy = 0, t0 = 0;
    h.addEventListener('touchstart', e => {
      y0 = e.touches.length === 1 && !esPC() && !e.target.closest('.bm-cuerpo, .bm-pie, button, input') ? e.touches[0].clientY : null;
      dy = 0; t0 = e.timeStamp;
    }, { passive: true });
    h.addEventListener('touchmove', e => {
      if (y0 == null) return;
      dy = Math.max(0, e.touches[0].clientY - y0);
      if (e.cancelable) e.preventDefault();
      h.classList.add('mueve'); h.style.transform = `translateY(${dy}px)`;
    }, { passive: false });
    const fin = e => {
      if (y0 == null) return;
      y0 = null; h.classList.remove('mueve');
      const rapido = dy > 20 && dy / Math.max(1, e.timeStamp - t0) > .5;
      if (e.type === 'touchend' && (dy > 70 || rapido)) cerrarHoja(); else h.style.transform = '';
    };
    h.addEventListener('touchend', fin, { passive: true });
    h.addEventListener('touchcancel', fin, { passive: true });
  });
  // Con el teclado abierto, que se alcance a bajar hasta el último resultado
  const vv = window.visualViewport;
  const alTeclado = () => {
    if (!raiz.isConnected) { vv.removeEventListener('resize', alTeclado); return; }
    raiz.style.setProperty('--teclado', Math.max(0, Math.round(window.innerHeight - vv.height)) + 'px');
  };
  if (vv) vv.addEventListener('resize', alTeclado);

  // ── Urgentes ──
  const car = $('.bm-car');
  const listaUrg = () => (o.urgentes ? o.urgentes.lista().filter(u => u.punto) : []);
  function entrarUrgentes() {
    const l = listaUrg().map(u => ({ ...u, m: metrosA(u.punto) }))
      .sort((a, b) => (a.alFinal ? 1 : 0) - (b.alFinal ? 1 : 0) || (a.m ?? Infinity) - (b.m ?? Infinity));
    if (!l.length) return;
    cerrarHoja(); o.cerrarFicha();
    urg = { lista: l.slice(0, TOPE_TARJETAS), total: l.length, foco: null };
    pintarTarjetas();
    raiz.classList.add('con-urg');
    car.hidden = false; car.scrollLeft = 0;
    pintarBarra();
    enfocar(urg.lista[0].id);
  }
  function salirUrgentes() {
    if (!urg) return;
    urg = null;
    clearTimeout(tmCar);
    car.hidden = true; car.innerHTML = '';
    raiz.classList.remove('con-urg');
    pintarBarra();
    if (o.map()) o.repintar();
  }
  function pintarTarjetas() {
    const n = urg.lista.length;
    car.innerHTML = urg.lista.map((u, i) => `
      <article class="bm-tj" data-id="${esc(u.id)}">
        <div class="e"><span>${esc(u.etiqueta)}</span><em>${n > 1 ? `${i + 1} de ${n}` : ''}${n > 1 && u.m != null ? ' · ' : ''}${enTexto(u.m)}</em>
          ${n > 1 ? `<span class="fl"><button type="button" data-pasar="-1" aria-label="Anterior"${i ? '' : ' disabled'}>${ic('izq', 16, 2.4)}</button><button type="button" data-pasar="1" aria-label="Siguiente"${i < n - 1 ? '' : ' disabled'}>${ic('der', 16, 2.4)}</button></span>` : ''}</div>
        <b>${esc(u.titulo)}</b>
        ${u.lineas.filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('')}
        <div class="bs"><button type="button" class="bm-b" data-ver>Ver orden</button><button type="button" class="bm-b p" data-ir>${ic('ir', 16)}Ir</button></div>
      </article>`).join('');
  }
  function enfocar(id) {
    const u = urg?.lista.find(x => x.id === id), m = o.map();
    if (!u || !m || urg.foco === id) return;
    urg.foco = id;
    // El punto queda en la parte libre: entre el texto de arriba y las tarjetas
    const alto = m.getSize().y, libre = esPC() ? alto - 250 : car.getBoundingClientRect().top - m.getContainer().getBoundingClientRect().top;
    const dy = alto / 2 - Math.max(120, 56 + (libre - 56) / 2);
    const giro = (m._rotate ? m.getBearing() || 0 : 0) * Math.PI / 180;
    const z = Math.max(m.getZoom(), 14);
    const c = m.project(L.latLng(u.punto), z).add([dy * Math.sin(giro), dy * Math.cos(giro)]);
    m.setView(m.unproject(c, z), z, { animate: true });
    o.repintar();
  }
  let tmCar = null;
  const alMedio = () => {
    const medio = car.getBoundingClientRect().left + car.clientWidth / 2;
    let mejor = null, d = Infinity;
    car.querySelectorAll('.bm-tj').forEach(t => { const r = t.getBoundingClientRect(), x = Math.abs(r.left + r.width / 2 - medio); if (x < d) { d = x; mejor = t; } });
    if (mejor) enfocar(mejor.dataset.id);
  };
  car.addEventListener('scroll', () => { clearTimeout(tmCar); tmCar = setTimeout(alMedio, 130); }, { passive: true });
  car.addEventListener('click', e => {
    const t = e.target.closest('.bm-tj'), u = t && urg?.lista.find(x => x.id === t.dataset.id);
    if (!u) return;
    const pasar = e.target.closest('[data-pasar]');
    if (pasar) { const v = pasar.dataset.pasar > 0 ? t.nextElementSibling : t.previousElementSibling; if (v) v.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' }); }
    else if (e.target.closest('[data-ver]')) o.urgentes.ver(u.id);
    else if (e.target.closest('[data-ir]')) window.open(`https://www.google.com/maps/dir/?api=1&destination=${u.punto[0]},${u.punto[1]}`, '_blank');
  });

  // ── Barra y texto de arriba ──
  function pintarBarra() {
    btn('buscar').classList.toggle('on', hoja === 'buscar');
    btn('filtrar').classList.toggle('on', hoja === 'filtrar' || hayFiltro());
    const t = btn('tercero'), lu = listaUrg(), n = lu.length;
    if (n || urg) {
      t.hidden = false;
      t.className = urg ? 'u on' : 'u';
      t.innerHTML = urg ? `${ic('x', 16, 2.6)}<span>${esc(o.urgentes.titulo)}</span>` : `${ic('alerta', 17)}<span>${n} ${esc(n === 1 ? o.urgentes.uno : o.urgentes.varios)}</span>`;
      const nuevas = lu.filter(u => !vistas.has(u.id));   // late unas veces cuando entra una que no estaba
      nuevas.forEach(u => vistas.add(u.id));
      if (nuevas.length && !urg) { t.classList.add('late'); t.onanimationend = () => t.classList.remove('late'); }
    } else if (o.extra) {
      t.hidden = !o.extra.hay();
      t.className = o.extra.activo() ? '' : 'apagado';
      t.innerHTML = `${simbolo(o.extra.simbolo)}<span>${esc(o.extra.texto)}</span>`;
    } else t.hidden = true;

    if (!o.chip) return;
    o.chip.classList.toggle('rojo', !!urg);
    o.chip.classList.toggle('filtrado', !urg && hayFiltro());
    if (urg) o.chip.innerHTML = `<b>${urg.total} ${esc(urg.total === 1 ? o.urgentes.uno : o.urgentes.varios)}</b><span>${urg.total > urg.lista.length ? `las ${urg.lista.length} más cercanas` : 'toca X para ver todo'}</span>`;
    else if (hayFiltro()) o.chip.innerHTML = `<b>Viendo ${cuantos(o.filtro.datos().filter(d => pasa(d)).length)}</b><button type="button">Quitar filtro</button>`;
    else { const [a, b] = o.resumen(); o.chip.innerHTML = `<b>${esc(a)}</b>${b ? `<span>${esc(b)}</span>` : ''}`; }
  }
  o.chip?.addEventListener('click', e => { if (e.target.closest('button')) { limpiar(); pintarBarra(); o.repintar(); } });
  raiz.querySelector('.bm-dk').addEventListener('click', e => {
    const b = e.target.closest('[data-b]');
    if (!b) return;
    if (b.dataset.b !== 'tercero') { if (b.dataset.b === 'buscar') salirUrgentes(); abrirHoja(b.dataset.b); }
    else if (urg) salirUrgentes();
    else if (b.classList.contains('u')) entrarUrgentes();
    else { o.extra.clic(); pintarBarra(); }
  });
  const nueva = $('.bm-ib.nueva'), gps = $('.bm-ib.gps');
  if (nueva) nueva.onclick = () => { cerrarHoja(); o.nueva(); };
  if (gps) gps.onclick = o.gps;

  /** Llamarla cuando cambian los datos (no en cada zoom). */
  function refrescar() {
    if (pedido_ && !urg && listaUrg().length) {   // desde el cuadro "Urgentes" del Inicio (con un respiro para el GPS)
      const vale = Date.now() - pedido_ < 20000; pedido_ = 0;
      if (vale) setTimeout(() => { if (raiz.isConnected && !urg) entrarUrgentes(); }, 900);
    }
    if (urg) {
      const vivos = new Map(listaUrg().map(u => [u.id, u]));
      const antes = urg.lista.length;
      urg.lista = urg.lista.filter(u => vivos.has(u.id));
      urg.total = vivos.size;
      if (!urg.lista.length) { salirUrgentes(); return; }
      if (urg.lista.length !== antes) {   // una ya se hizo: seguir con la que queda a la vista
        const x = car.scrollLeft;
        pintarTarjetas(); car.scrollLeft = x;
        if (!urg.lista.some(u => u.id === urg.foco)) { clearTimeout(tmCar); tmCar = setTimeout(alMedio, 60); }
      }
    }
    pintarBarra();
    if (hoja === 'filtrar') pintarFiltro();
  }

  return {
    pasa: d => pasa(d), hayFiltro, limpiar: () => { limpiar(); pintarBarra(); }, refrescar,
    enUrgentes: () => !!urg, urgente: () => urg?.foco || null, esUrgenteVista: id => !!urg?.lista.some(u => u.id === id),
    cerrar: () => { cerrarHoja(); salirUrgentes(); },
    ocultar: si => { if (si) { cerrarHoja(); salirUrgentes(); } wrapper.classList.toggle('bm-oculta', !!si); },
  };
}

/** Anillo que late sobre un punto unos segundos (al llegar desde la búsqueda). */
export function senalar(map, latlng) {
  if (!map) return;
  const m = L.marker(latlng, { interactive: false, zIndexOffset: 1500, icon: L.divIcon({ className: '', html: '<div class="bm-aro"></div>', iconSize: [44, 44], iconAnchor: [22, 22] }) }).addTo(map);
  setTimeout(() => { try { map.removeLayer(m); } catch { /* el mapa ya se cerró */ } }, 5000);
}
