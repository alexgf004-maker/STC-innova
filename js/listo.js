// Pantalla de "¡Listo!" (rediseño): aparece al marcar una orden realizada.
// Muestra el avance de la meta del día y la siguiente orden más cercana,
// para seguir sin volver a buscar en el mapa. Se cierra sola si no se toca.
import { escapeHtml } from './ui.js';

let tm_ = null;

export function mostrarListo({ titulo = '¡Listo!', sub = 'Orden realizada', hechasHoy = 0, meta = 0, siguiente = null, onSiguiente = null } = {}) {
  cerrarListo();
  const pct = meta > 0 ? Math.min(100, Math.round(hechasHoy / meta * 100)) : 0;
  const faltan = Math.max(0, meta - hechasHoy);
  const el = document.createElement('div');
  el.className = 'listo-fondo';
  el.id = 'pantalla-listo';
  el.innerHTML = `
    <div class="listo-caja" role="dialog" aria-label="${escapeHtml(titulo)}">
      <div class="listo-ok"><svg viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg></div>
      <div class="listo-tit">${escapeHtml(titulo)}</div>
      <div class="listo-sub">${escapeHtml(sub)}</div>
      ${meta > 0 ? `
      <div class="listo-meta">
        <div class="listo-meta-fila"><span>Meta de hoy</span><b>${hechasHoy} / ${meta}</b></div>
        <div class="listo-barra"><i style="width:0%" data-w="${pct}"></i></div>
        <div class="listo-meta-txt">${faltan ? `Falta${faltan > 1 ? 'n' : ''} ${faltan} para la meta` : 'Meta alcanzada. Buen trabajo'}</div>
      </div>` : `<div class="listo-meta"><div class="listo-meta-fila"><span>Hechas hoy</span><b>${hechasHoy}</b></div></div>`}
      ${siguiente ? `
      <div class="listo-sig">
        <small>Siguiente${siguiente.dist ? ` · ${escapeHtml(siguiente.dist)}` : ''}</small>
        <b>${escapeHtml(siguiente.titulo || '')}</b>
        <span>${escapeHtml(siguiente.cliente || '')}</span>
      </div>` : ''}
      <div class="listo-acc">
        ${siguiente && onSiguiente ? '<button class="listo-btn principal" data-a="sig">Ir a la siguiente</button>' : ''}
        <button class="listo-btn" data-a="cerrar">${siguiente && onSiguiente ? 'Seguir en el mapa' : 'Listo'}</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  requestAnimationFrame(() => {
    el.classList.add('abierto');
    const b = el.querySelector('.listo-barra i');
    if (b) setTimeout(() => { b.style.width = b.dataset.w + '%'; }, 250);
  });
  el.addEventListener('click', e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'sig') { cerrarListo(); onSiguiente?.(); }
    else if (a === 'cerrar' || e.target === el) cerrarListo();
  });
  tm_ = setTimeout(cerrarListo, 12000);
}

export function cerrarListo() {
  clearTimeout(tm_);
  const el = document.getElementById('pantalla-listo');
  if (!el) return;
  el.classList.remove('abierto');
  setTimeout(() => el.remove(), 250);
}
