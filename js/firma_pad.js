/**
 * js/firma_pad.js
 * Recuadro para firmar con el dedo en la pantalla del teléfono. Lo usan la
 * jornada de Mantenimiento (firma de cada persona) y el checklist de la moto
 * de Factibilidades (firma del conductor).
 * abrirPad(nombre, onGuardar(imagenPng)) -> imagen pequeña (420 px de ancho,
 * fondo blanco como el papel, ~5-10 KB) en data URL.
 */
import { toast, escapeHtml } from './ui.js';

const esc = v => escapeHtml(v == null ? '' : String(v));

export function abrirPad(nombre, onGuardar) {
  document.getElementById('mn-firma')?.remove();
  const el = document.createElement('div');
  el.id = 'mn-firma';
  el.className = 'mn-firma-fondo';
  el.innerHTML = `<div class="mn-firma-caja">
      <div style="font-size:15px;font-weight:700">Firma de ${esc(nombre)}</div>
      <div style="font-size:12px;color:var(--text-3);margin:2px 0 10px">Firma con el dedo dentro del recuadro</div>
      <canvas class="mn-firma-lienzo"></canvas>
      <div style="display:flex;gap:8px;margin-top:12px">
        <button class="btn-action ${document.body.dataset.area || 'mn'}" id="mnf-limpiar" style="flex:1">Limpiar</button>
        <button class="btn-action outline" id="mnf-cancelar" style="flex:1">Cancelar</button>
        <button class="btn-primary" id="mnf-ok" style="flex:1.3;justify-content:center">Guardar firma</button>
      </div>
    </div>`;
  document.body.appendChild(el);
  const cv = el.querySelector('canvas');
  const dpr = window.devicePixelRatio || 1;
  const r = cv.getBoundingClientRect();
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr);
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#111827';
  let trazando = false, trazos = 0, ult = null;
  const punto = e => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); cv.setPointerCapture(e.pointerId); trazando = true; ult = punto(e); ctx.beginPath(); ctx.arc(ult.x, ult.y, 1.2, 0, Math.PI * 2); ctx.fillStyle = '#111827'; ctx.fill(); trazos++; });
  cv.addEventListener('pointermove', e => {
    if (!trazando) return;
    e.preventDefault();
    const p = punto(e);
    ctx.beginPath(); ctx.moveTo(ult.x, ult.y); ctx.lineTo(p.x, p.y); ctx.stroke();
    ult = p;
  });
  const fin = () => { trazando = false; };
  cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
  el.querySelector('#mnf-limpiar').onclick = () => { ctx.clearRect(0, 0, cv.width, cv.height); trazos = 0; };
  el.querySelector('#mnf-cancelar').onclick = () => el.remove();
  el.querySelector('#mnf-ok').onclick = () => {
    if (!trazos) { toast('Falta la firma', 'warn'); return; }
    // Imagen pequeña (420 px de ancho, fondo blanco como el papel): ~5-10 KB
    const k = Math.min(1, 420 / cv.width);
    const out = document.createElement('canvas');
    out.width = Math.round(cv.width * k); out.height = Math.round(cv.height * k);
    const o = out.getContext('2d');
    o.fillStyle = '#fff'; o.fillRect(0, 0, out.width, out.height);
    o.drawImage(cv, 0, 0, out.width, out.height);
    el.remove();
    onGuardar(out.toDataURL('image/png'));
  };
}
