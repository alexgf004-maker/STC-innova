/**
 * js/selector.js
 * Selector con el diseño de la app en lugar de la lista nativa del teléfono
 * (el recuadro gris de Android, que no se puede estilizar).
 *
 * Toma un <select> normal, lo esconde y pone en su lugar un botón con el
 * texto elegido; al tocarlo abre una hoja desde abajo con las opciones en
 * filas grandes (la elegida marcada con el color del área) y un buscador si
 * hay muchas. Al elegir, cambia el valor del <select> y dispara 'change', así
 * el código que ya escuchaba el <select> sigue igual. Si el <select> cambia
 * sus opciones (innerHTML), el botón se actualiza solo.
 *
 * Uso: mejorarSelects(contenedor)  ·  título de la hoja: data-titulo en el <select>
 * data-con-vacia: la opción sin valor ("Todas…") también se puede elegir (filtros)
 * Por ahora lo usa Mantenimiento; sirve para cualquier pantalla.
 */
import { escapeHtml } from './ui.js';

const esc = v => escapeHtml(v == null ? '' : String(v));
const CHEV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><polyline points="6 9 12 15 18 9"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" width="13" height="13"><polyline points="20 6 9 17 4 12"/></svg>';
const LUPA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
const ID = 'sel-hoja';
const CON_BUSCADOR = 8;

/** Mejora todos los <select class="form-input"> de `raiz` (una sola vez cada uno). */
export function mejorarSelects(raiz) {
  raiz?.querySelectorAll('select.form-input:not([data-mejorado])').forEach(mejorarSelect);
}

export function mejorarSelect(sel) {
  if (!sel || sel.dataset.mejorado) return;
  sel.dataset.mejorado = '1';
  sel.classList.add('sel-nativo');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'form-input sel-boton';
  btn.style.cssText = sel.style.cssText;   // márgenes que traía el <select>
  sel.after(btn);
  const pintar = () => {
    const o = sel.selectedOptions[0];
    const vacio = !o || (o.value === '' && !('conVacia' in sel.dataset));
    btn.innerHTML = `<span class="sel-txt${vacio ? ' vacio' : ''}">${esc(o ? o.textContent : '')}</span><span class="sel-chev">${CHEV}</span>`;
    btn.disabled = sel.disabled;
  };
  pintar();
  new MutationObserver(pintar).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
  sel.addEventListener('change', pintar);
  btn.onclick = () => abrirLista(sel, pintar);
}

function cerrarLista() { document.getElementById(ID)?.remove(); }

function abrirLista(sel, pintar) {
  cerrarLista();
  const opciones = [...sel.options].map((o, i) => ({ i, v: o.value, txt: o.textContent, on: o.selected })).filter(o => o.v !== '' || 'conVacia' in sel.dataset);
  const titulo = sel.dataset.titulo || (sel.options[0]?.value === '' ? sel.options[0].textContent.replace(/…$/, '') : 'Elige una opción');
  const el = document.createElement('div');
  el.id = ID;
  el.className = 'sel-fondo';
  el.innerHTML = `
    <div class="sel-caja" role="dialog" aria-modal="true" aria-label="${esc(titulo)}">
      <div class="sheet-handle"></div>
      <div class="sel-tit">${esc(titulo)}</div>
      ${opciones.length > CON_BUSCADOR ? `<div class="sel-buscar">${LUPA}<input type="search" placeholder="Buscar…" autocomplete="off"/></div>` : ''}
      <div class="sel-lista">
        ${opciones.length ? opciones.map(o => `<button type="button" class="sel-op${o.on ? ' on' : ''}" data-i="${o.i}" data-v="${esc(o.v)}">
            <span class="sel-op-txt">${esc(o.txt)}</span><span class="sel-op-check">${o.on ? CHECK : ''}</span></button>`).join('')
          : `<div class="sel-vacio">${esc(sel.options[0]?.textContent || 'No hay opciones')}</div>`}
      </div>
    </div>`;
  document.body.appendChild(el);
  el.addEventListener('click', e => { if (e.target === el) cerrarLista(); });
  const tecla = e => { if (e.key === 'Escape') { cerrarLista(); document.removeEventListener('keydown', tecla); } };
  document.addEventListener('keydown', tecla);
  el.querySelectorAll('.sel-op').forEach(b => b.onclick = () => {
    sel.selectedIndex = +b.dataset.i;
    cerrarLista();
    pintar();
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  const buscar = el.querySelector('.sel-buscar input');
  if (buscar) buscar.oninput = () => {
    const q = buscar.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    el.querySelectorAll('.sel-op').forEach(b => {
      const t = b.textContent.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      b.style.display = !q || t.includes(q) ? '' : 'none';
    });
  };
  el.querySelector('.sel-op.on')?.scrollIntoView({ block: 'center' });
}
