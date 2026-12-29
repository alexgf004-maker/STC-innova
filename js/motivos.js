// Motivos de visita por área (rediseño). La oficina los edita desde la app
// (agregar, quitar y ordenar); quedan en config/motivos_visita, un campo
// por área. Sin conexión o sin lista guardada se usan los de siempre.
// En el teléfono, los que ese técnico usa más suben al principio.
import { db } from './firebase.js';
import { escapeHtml, toast } from './ui.js';

export const MOTIVOS_DEFECTO = {
  CAMBIOS: ['Medidor interno', 'Medidor sobre techo', 'Panal de abejas cerca', 'Cliente ausente'],
  AMI: ['Medidor interno', 'Medidor sobre techo', 'Panal de abejas cerca', 'Cliente ausente'],
};
const DOC = () => db.collection('config').doc('motivos_visita');
let cache_ = null;

export async function leerMotivos(area) {
  if (!cache_) {
    try { const d = await DOC().get(); cache_ = d.exists ? (d.data() || {}) : {}; }
    catch (e) { cache_ = null; return [...(MOTIVOS_DEFECTO[area] || [])]; }
  }
  const lista = Array.isArray(cache_[area]) && cache_[area].length ? cache_[area] : (MOTIVOS_DEFECTO[area] || []);
  return lista.map(m => String(m).trim()).filter(Boolean);
}

const CLAVE_USO = area => `innova_motivos_uso_${area}`;
function usos(area) { try { return JSON.parse(localStorage.getItem(CLAVE_USO(area)) || '{}'); } catch (e) { return {}; } }
export function anotarUso(area, motivo) {
  const u = usos(area); u[motivo] = (u[motivo] || 0) + 1;
  try { localStorage.setItem(CLAVE_USO(area), JSON.stringify(u)); } catch (e) {}
}

// Pinta los motivos en un contenedor: buscador (si son muchos), chips con los
// más usados primero y "Otro…" que pide escribirlo. Devuelve una función que
// da el motivo elegido (o null).
export async function pintarMotivos(cont, area, { alElegir = null } = {}) {
  const lista = await leerMotivos(area);
  const u = usos(area);
  const orden = [...lista].sort((a, b) => (u[b] || 0) - (u[a] || 0) || lista.indexOf(a) - lista.indexOf(b));
  const masUsados = orden.filter(m => u[m]).slice(0, 3);
  let elegido = null;
  cont.innerHTML = `
    ${lista.length > 8 ? `<input class="form-input mv-buscar" type="search" placeholder="Buscar motivo…" autocomplete="off">` : ''}
    ${masUsados.length ? '<div class="mv-sub">Los que más usas</div>' : ''}
    <div class="mv-chips">
      ${orden.map(m => `<button type="button" class="mv-chip${masUsados.includes(m) ? ' usado' : ''}" data-val="${escapeHtml(m)}">${escapeHtml(m)}</button>`).join('')}
      <button type="button" class="mv-chip otro" data-otro="1">Otro…</button>
    </div>
    <input class="form-input mv-otro" type="text" maxlength="80" placeholder="Escribe el motivo" hidden>`;
  const otroInp = cont.querySelector('.mv-otro');
  cont.querySelector('.mv-chips').addEventListener('click', e => {
    const b = e.target.closest('.mv-chip'); if (!b) return;
    cont.querySelectorAll('.mv-chip').forEach(c => c.classList.toggle('active', c === b));
    if (b.dataset.otro) { elegido = '__otro'; otroInp.hidden = false; otroInp.focus(); }
    else { elegido = b.dataset.val; otroInp.hidden = true; }
    alElegir?.(elegido);
  });
  cont.querySelector('.mv-buscar')?.addEventListener('input', e => {
    const q = e.target.value.trim().toLowerCase();
    cont.querySelectorAll('.mv-chip:not(.otro)').forEach(c => { c.hidden = q && !c.dataset.val.toLowerCase().includes(q); });
  });
  return () => elegido === '__otro' ? (otroInp.value.trim() || null) : elegido;
}

// Editor de la oficina: una ventana con la lista del área para agregar,
// quitar y subir/bajar. Guarda en config/motivos_visita.
export async function abrirEditorMotivos(area, titulo = 'Motivos de visita') {
  cache_ = null;
  let lista = await leerMotivos(area);
  document.getElementById('sheet-motivos-ed')?.remove();
  const el = document.createElement('div');
  el.className = 'sheet-backdrop'; el.id = 'sheet-motivos-ed';
  el.innerHTML = `<div class="sheet"><div class="sheet-handle"></div>
    <div class="sheet-title">${escapeHtml(titulo)}</div>
    <div class="sheet-body">
      <p class="mv-ayuda">Los técnicos eligen de esta lista al registrar una visita. También pueden escribir "Otro".</p>
      <div class="mv-ed-lista" id="mv-ed-lista"></div>
      <div class="mv-ed-nuevo"><input class="form-input" id="mv-ed-inp" maxlength="80" placeholder="Nuevo motivo"><button class="btn-action outline" id="mv-ed-add" type="button">Agregar</button></div>
      <button class="btn-primary full" id="mv-ed-guardar" type="button" style="margin-top:14px">Guardar lista</button>
    </div></div>`;
  document.body.appendChild(el);
  const ico = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16">${d}</svg>`;
  const pintar = () => {
    document.getElementById('mv-ed-lista').innerHTML = lista.length ? lista.map((m, i) => `
      <div class="mv-ed-fila"><span>${escapeHtml(m)}</span>
        <button type="button" data-a="sub" data-i="${i}" aria-label="Subir" ${i === 0 ? 'disabled' : ''}>${ico('<polyline points="18 15 12 9 6 15"/>')}</button>
        <button type="button" data-a="baj" data-i="${i}" aria-label="Bajar" ${i === lista.length - 1 ? 'disabled' : ''}>${ico('<polyline points="6 9 12 15 18 9"/>')}</button>
        <button type="button" data-a="del" data-i="${i}" aria-label="Quitar" class="rojo">${ico('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>')}</button>
      </div>`).join('') : '<div class="mv-ayuda">Sin motivos: los técnicos solo podrán escribir "Otro".</div>';
  };
  pintar();
  el.querySelector('#mv-ed-lista').addEventListener('click', e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const i = Number(b.dataset.i);
    if (b.dataset.a === 'del') lista.splice(i, 1);
    if (b.dataset.a === 'sub' && i > 0) [lista[i - 1], lista[i]] = [lista[i], lista[i - 1]];
    if (b.dataset.a === 'baj' && i < lista.length - 1) [lista[i + 1], lista[i]] = [lista[i], lista[i + 1]];
    pintar();
  });
  const agregar = () => {
    const inp = el.querySelector('#mv-ed-inp'); const v = inp.value.trim();
    if (!v) return;
    if (lista.some(m => m.toLowerCase() === v.toLowerCase())) { toast('Ese motivo ya está en la lista', 'warn'); return; }
    lista.push(v); inp.value = ''; pintar(); inp.focus();
  };
  el.querySelector('#mv-ed-add').addEventListener('click', agregar);
  el.querySelector('#mv-ed-inp').addEventListener('keydown', e => { if (e.key === 'Enter') agregar(); });
  el.querySelector('#mv-ed-guardar').addEventListener('click', async () => {
    try {
      await DOC().set({ [area]: lista }, { merge: true });
      cache_ = null;
      toast('Motivos guardados', 'ok');
      el.classList.remove('open'); setTimeout(() => el.remove(), 300);
    } catch (err) {
      toast(err?.code === 'permission-denied' ? 'Solo un administrador puede cambiar los motivos' : 'No se pudo guardar', 'error');
    }
  });
  el.addEventListener('click', e => { if (e.target === el) { el.classList.remove('open'); setTimeout(() => el.remove(), 300); } });
  requestAnimationFrame(() => el.classList.add('open'));
}
