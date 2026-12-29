/**
 * js/views/areas.js
 * Selector de áreas de trabajo. Punto único de entrada a las vistas de
 * órdenes (Cambios y, en el futuro, Caracterización y otras).
 *
 * Con UNA sola área habilitada, entra directo a esa área (sin pantalla
 * intermedia). Cuando haya más de una, muestra la lista para elegir.
 *
 * Para agregar un área nueva: se registra aquí en AREAS_DISPONIBLES.
 */

import { navigateTo } from '../router.js';
import { db } from '../firebase.js';
import { tecnicosActivos, actual } from '../vivo.js';
import { hechoHoy } from '../hecho_hoy.js';
import { escapeHtml } from '../ui.js';
import { areaVisible } from '../areas_ocultas.js';

// Áreas con vista de órdenes propia. `tab` es el id del módulo en /views/.
// Mismo orden, textos e iconos que las tarjetas de Campañas del Dashboard.
const AREAS_DISPONIBLES = [
  {
    id: 'cambios',
    tab: 'cambios',
    label: 'Cambios',
    sub: 'Cambio de medidores',
    color: '#2dd4bf',
    grad: 'cm',
    detalle: 'Órdenes, mapa y confirmación',
    icon: '<circle cx="12" cy="12" r="3"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  },
  {
    id: 'caracterizacion',
    tab: 'caracterizacion',
    label: 'Caracterización',
    sub: 'Instalación y retiro',
    color: '#ef4444',
    grad: 'cr',
    detalle: 'Titular, suplentes y retiros',
    icon: '<path d="M3 3v18h18"/><path d="M18 17V9M13 17V5M8 17v-3"/>',
  },
  {
    id: 'ami',
    tab: 'ami',
    label: 'AMI',
    sub: 'Medidores remotos',
    color: '#a78bfa',
    grad: 'am',
    detalle: 'Ruta del día, metas y condominios',
    icon: '<path d="M4.9 16.1a10 10 0 010-8.2M7.8 13.8a6 6 0 010-3.6M19.1 7.9a10 10 0 010 8.2M16.2 10.2a6 6 0 010 3.6"/><circle cx="12" cy="12" r="2"/>',
  },
  {
    id: 'reclamos',
    tab: 'reclamos',
    label: 'Reclamos SIGET',
    sub: 'Bitácora de órdenes',
    color: '#fbbf24',
    grad: 'rc',
    detalle: 'Registro de reclamos atendidos',
    icon: '<path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/>',
  },  {
    id: 'factibilidades',
    tab: 'factibilidades',
    label: 'Factibilidades',
    sub: 'Verificación de conexión',
    color: '#f472b6',
    grad: 'fb',
    detalle: 'Semáforo de días hábiles y mapa',
    icon: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 01-2 2H6a2 2 0 01-2-2V5a2 2 0 012-2h9"/>',
  },  {
    id: 'mantenimiento',
    tab: 'mantenimiento',
    label: 'Mantenimiento',
    sub: 'No eléctrico',
    color: '#fb8c5a',
    grad: 'mn',
    detalle: 'Jornadas en subestaciones, fotos y firmas',
    icon: '<path d="M14.7 6.3a1 1 0 000 1.4l1.6 1.6a1 1 0 001.4 0l3.77-3.77a6 6 0 01-7.94 7.94l-6.91 6.91a2.12 2.12 0 01-3-3l6.91-6.91a6 6 0 017.94-7.94l-3.76 3.76z"/>',
  },
];

export function init(container, session) {
  const disponibles = AREAS_DISPONIBLES.filter(a => areaVisible(a.label)); // ver js/areas_ocultas.js

  // Una sola área -> entrar directo, sin pantalla intermedia
  if (disponibles.length === 1) {
    navigateTo(disponibles[0].tab);
    return;
  }

  // Rediseño "Equipo y accesos": por área, lo que espera revisión, lo hecho
  // hoy y quién está en campo (por pareja), con accesos directos.
  const svg = (d, n = 18) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" width="${n}" height="${n}">${d}</svg>`;
  const tarjeta = a => `
    <div class="ar-card ds-card" onclick="window.__router.navigateTo('${a.tab}')">
      <div class="ar-cab">
        <span class="ar-ic ${a.grad}">${svg(a.icon)}</span>
        <div style="min-width:0"><b>${a.label}</b><small>${a.sub}</small></div>
        <span class="ar-flecha">${svg('<polyline points="9 18 15 12 9 6"/>', 17)}</span>
      </div>
      <div class="ar-pend" id="ar-pend-${a.id}"><span class="ar-cargando">…</span></div>
      <div class="ar-hoy"><span>Hechas hoy</span><b id="ar-hoy-${a.id}">—</b></div>
      <div class="ar-barra"><i id="ar-barra-${a.id}" class="${a.grad}" style="width:0%"></i></div>
      <div class="ar-lbl">En campo</div>
      <div class="ar-eq" id="ar-eq-${a.id}"><span class="ar-cargando">Cargando…</span></div>
      <div class="ar-acc">
        <button class="ar-btn principal" id="ar-rev-${a.id}" hidden></button>
        <button class="ar-btn" onclick="event.stopPropagation();window.__router.navigateTo('${a.tab}')">Abrir ${a.label}</button>
      </div>
    </div>`;

  container.scrollTop = 0;
  container.innerHTML = `
    <div class="ds-view anim-up">
      <div style="margin-bottom:20px">
        <div style="font-size:24px;font-weight:600;letter-spacing:-.02em;line-height:1.15">Áreas de trabajo</div>
        <div style="font-size:12px;color:var(--text-4);margin-top:4px" id="ar-sub">${new Date().toLocaleDateString('es-SV', { weekday: 'long', day: 'numeric', month: 'long' })}</div>
      </div>
      <div class="ar-grid">${disponibles.map(tarjeta).join('')}</div>
    </div>`;
  // "Revisar N": AMI entra con la hoja "Por confirmar" ya abierta (ruta y condominios)
  disponibles.forEach(a => {
    container.querySelector(`#ar-rev-${a.id}`).onclick = async e => {
      e.stopPropagation();
      if (a.id === 'ami') { try { (await import('./ami.js')).alEntrar('confirmar'); } catch { /* entra al Panel */ } }
      window.__router.navigateTo(a.tab);
    };
  });
  cargarDatos(disponibles);
}

// id de la tarjeta -> área como se guarda en Firestore
const AREA_DE = { cambios: 'CAMBIOS', caracterizacion: 'Caracterizacion', ami: 'AMI', reclamos: 'Reclamos', factibilidades: 'Factibilidades', mantenimiento: 'Mantenimiento' };
// Lo que espera revisión de la oficina (mismas consultas que el Inicio)
const POR_REVISAR = {
  cambios: { col: 'cambios_ordenes', campo: 'estadoCampo', valor: 'hecha', txt: 'por aprobar' },
  caracterizacion: { col: 'caracterizacion_ordenes', campo: 'estado', valor: 'por_confirmar', txt: 'por confirmar' },
  ami: { col: 'ami_ordenes', campo: 'estadoCampo', valor: 'hecha', txt: 'por confirmar' },
};

async function cargarDatos(disponibles) {
  const iniciales = n => String(n || '').trim().split(/\s+/).slice(0, 2).map(p => (p.match(/[\p{L}\p{N}]/u) || [''])[0]).join('').toUpperCase() || '?';
  const ponerHTML = (id, h) => { const el = document.getElementById(id); if (el) el.innerHTML = h; };
  const [tecs, eventos, revs] = await Promise.all([
    tecnicosActivos(db).catch(() => []),
    hechoHoy().catch(() => []),
    Promise.all(disponibles.map(a => {
      const r = POR_REVISAR[a.id];
      if (!r) return Promise.resolve(null);
      const enVivo = actual(`${r.col}|*`);
      if (enVivo) return Promise.resolve(enVivo.filter(o => o[r.campo] === r.valor && !o.archivada).length);
      return db.collection(r.col).where(r.campo, '==', r.valor).limit(a.id === 'ami' ? 1000 : 300).get().then(s => s.docs.filter(d => !d.data().archivada).length).catch(() => null);
    })),
  ]);
  if (!document.querySelector('.ar-grid')) return;   // ya salió de Áreas
  const enCampo = tecs.filter(u => u.asignacionActual?.area && u.asignacionActual?.destino);
  const sub = document.getElementById('ar-sub');
  if (sub) sub.textContent += ` · ${enCampo.length} técnico${enCampo.length !== 1 ? 's' : ''} en campo`;
  const maxHoy = Math.max(1, ...disponibles.map(a => eventos.filter(e => e.area === AREA_DE[a.id]).length));
  disponibles.forEach((a, i) => {
    const area = AREA_DE[a.id];
    const n = revs[i];
    const r = POR_REVISAR[a.id];
    ponerHTML(`ar-pend-${a.id}`, n ? `<span class="ar-pend-n">${n >= 300 ? '300+' : n}</span><span class="ar-pend-t">${r.txt}</span>`
      : n === 0 ? '<span class="ar-al-dia">Al día, nada pendiente</span>'
      : `<span class="ar-pend-t">${a.detalle}</span>`);
    const btn = document.getElementById(`ar-rev-${a.id}`);
    if (btn && n) { btn.hidden = false; btn.textContent = `Revisar ${n >= 300 ? '300+' : n}`; }
    const hoy = eventos.filter(e => e.area === area).length;
    ponerHTML(`ar-hoy-${a.id}`, String(hoy));
    const barra = document.getElementById(`ar-barra-${a.id}`);
    if (barra) setTimeout(() => { barra.style.width = Math.round(hoy / maxHoy * 100) + '%'; }, 80);
    // Equipo: una ficha por pareja (o por técnico en las áreas individuales)
    const grupos = {};
    enCampo.filter(u => u.asignacionActual.area === area).forEach(u => {
      const d = u.asignacionActual.destino;
      (grupos[d] = grupos[d] || []).push(u.displayName || '');
    });
    const claves = Object.keys(grupos).sort((x, y) => x.localeCompare(y, 'es', { numeric: true }));
    ponerHTML(`ar-eq-${a.id}`, claves.length ? claves.map(d => `
      <span class="ar-chip" title="${escapeHtml(grupos[d].join(', '))}">
        <span class="ar-avs">${grupos[d].slice(0, 3).map(nm => `<i>${escapeHtml(iniciales(nm))}</i>`).join('')}</span>${escapeHtml(String(d).replace('Pareja ', 'P'))}
      </span>`).join('') : '<span class="ar-cargando">Nadie asignado hoy</span>');
  });
}
