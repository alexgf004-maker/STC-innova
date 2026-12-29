/**
 * js/router.js
 * Navegación entre tabs y renderizado de vistas.
 * Cada vista exporta init(container, session).
 */

import { getNavIcon, activarPestanasAnimadas } from './ui.js';
import { esConsultaTransformadores } from './transformadores.js';
import { areaVisible } from './areas_ocultas.js';

const NAV_CONFIGS = {
  admin: [
    { id: 'home',     label: 'Inicio',    icon: 'home' },
    { id: 'areas',    label: 'Áreas',     icon: 'zap',   color: 'cm'  },
    { id: 'bodega',   label: 'Bodega',    icon: 'box',   color: 'bod' },
    { id: 'productividad', label: 'Metas', pcLabel: 'Productividad', icon: 'trend' },
    { id: 'usuarios', label: 'Usuarios',  icon: 'users' },
  ],
  asistente: [
    { id: 'home',     label: 'Inicio',    icon: 'home' },
    { id: 'areas',    label: 'Áreas',     icon: 'zap',   color: 'cm'  },
    { id: 'bodega',   label: 'Bodega',    icon: 'box',   color: 'bod' },
    { id: 'productividad', label: 'Metas', pcLabel: 'Productividad', icon: 'trend' },
    { id: 'usuarios', label: 'Usuarios',  icon: 'users' },
  ],
  tecnico_cambios: [
    { id: 'home',    label: 'Inicio',  icon: 'home' },
    { id: 'cambios', label: 'Órdenes', icon: 'list', color: 'cm' },
    { id: 'mapa',    label: 'Mapa',    icon: 'map',  color: 'cm' },
    { id: 'bodega',  label: 'Bodega',  icon: 'box',  color: 'bod' },
  ],
  tecnico_caracterizacion: [
    { id: 'home',                label: 'Inicio',  icon: 'home' },
    { id: 'caracterizacion',     label: 'Órdenes', icon: 'list', color: 'cr' },
    { id: 'caracterizacion_mapa',label: 'Mapa',    icon: 'map',  color: 'cr' },
    { id: 'bodega',              label: 'Bodega',  icon: 'box', color: 'bod' },
  ],
  // Caracterización, solo consulta de transformadores (ver js/transformadores.js)
  tecnico_transformadores: [
    { id: 'home',            label: 'Inicio',   icon: 'home' },
    { id: 'caracterizacion', label: 'Consulta', icon: 'map', color: 'cr' },
  ],
  tecnico_reclamos: [
    { id: 'home',     label: 'Inicio',  icon: 'home' },
    { id: 'reclamos', label: 'Reclamos', icon: 'list', color: 'cm' },
    { id: 'bodega',   label: 'Bodega',  icon: 'box', color: 'bod' },
  ],
  tecnico_ami: [
    { id: 'home',     label: 'Inicio',  icon: 'home' },
    { id: 'ami',      label: 'Órdenes', icon: 'list', color: 'am' },
    { id: 'ami_mapa', label: 'Mapa',    icon: 'map',  color: 'am' },
    { id: 'bodega',   label: 'Bodega',  icon: 'box', color: 'bod' },
  ],
  tecnico_factibilidades: [
    { id: 'home',               label: 'Inicio',  icon: 'home' },
    { id: 'factibilidades',     label: 'Órdenes', icon: 'list', color: 'fb' },
    { id: 'factibilidades_mapa',label: 'Mapa',    icon: 'map',  color: 'fb' },
  ],
  tecnico_mantenimiento: [
    { id: 'home',          label: 'Inicio',   icon: 'home' },
    { id: 'mantenimiento', label: 'Jornadas', icon: 'list', color: 'mn' },
  ],
  tecnico_none: [
    { id: 'home', label: 'Inicio', icon: 'home' },
  ],
};

const viewCache   = {};
let currentTab    = null;
let currentSession = null;
const navHistory  = [];   // pila de tabs visitados para "regresar"
const contentArea = document.getElementById('content-area');
const navbar      = document.getElementById('navbar');

export function initRouter(session) {
  currentSession = session;
  buildNavbar(session);
  activarPestanasAnimadas(contentArea);
  // Tras "Reintentar" (recarga), volver a la pantalla que no abrió
  let volver = null;
  try { volver = sessionStorage.getItem('router_volver_a'); sessionStorage.removeItem('router_volver_a'); } catch {}
  navigateTo(volver && /^[a-z_]+$/.test(volver) ? volver : 'home');
}

export function goBack() {
  const prev = navHistory.pop();
  navigateTo(prev || 'home', true);
}

export function canGoBack() {
  return navHistory.length > 0;
}

// Convierte el logo del topbar en botón "regresar" cuando hay historial.
function actualizarBotonRegreso() {
  const logo = document.querySelector('.topbar-logo');
  if (!logo) return;
  const hayRegreso = navHistory.length > 0;
  if (hayRegreso) {
    logo.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" width="20" height="20"><polyline points="15 18 9 12 15 6"/></svg>`;
    logo.style.cursor = 'pointer';
    logo.setAttribute('title', 'Regresar');
    logo.onclick = () => window.__router.goBack();
  } else {
    logo.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>`;
    logo.style.cursor = 'default';
    logo.removeAttribute('title');
    logo.onclick = null;
  }
}

export async function navigateTo(tabId, _esRegreso) {
  if (currentTab === tabId && tabId !== 'otc_mapa') {
    // Oficina: tocar en el menú el área donde ya está vuelve a su Panel (el
    // mapa tapa las pestañas y en la PC no había otra forma de regresar).
    contentArea.querySelector(':is(.cambios-tab, .area-tab)[data-tab="panel"]:not(.active)')?.click();
    return;
  }

  // Las pestañas principales del navbar reinician el historial (nuevo inicio).
  // Las sub-vistas (mapas, cambios, caracterizacion) se apilan para poder regresar.
  const TABS_PRINCIPALES = ['home','areas','bodega','productividad','usuarios'];
  if (!_esRegreso) {
    if (TABS_PRINCIPALES.includes(tabId)) {
      navHistory.length = 0;                 // reiniciar
    } else if (currentTab) {
      navHistory.push(currentTab);           // apilar de dónde venimos
      if (navHistory.length > 20) navHistory.shift();
    }
  }

  // 'cambios' y 'caracterizacion' viven bajo la pestaña 'areas'
  // (admin/asistente no tienen pestaña propia de cada área).
  const bajoAreas = ['cambios','caracterizacion','caracterizacion_mapa','reclamos','ami','ami_mapa','factibilidades','factibilidades_mapa','mantenimiento'];
  // Si la vista tiene su propia pestaña (el técnico sí tiene "Órdenes" y
  // "Mapa"), se resalta esa; si no, la de Áreas. Antes al técnico no se le
  // marcaba ninguna pestaña en Órdenes ni en Mapa.
  const tienePestana = !!document.querySelector(`.nav-item[data-tab="${tabId}"]`);
  const tabResaltado = !tienePestana && bajoAreas.includes(tabId) ? 'areas' : tabId;
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.tab === tabResaltado);
  });
  aplicarTemaArea(tabId);

  // otc_mapa — renderiza mapa OTC directamente
  if (tabId === 'otc_mapa') {
    currentTab = tabId;
    window.__router.currentTab = tabId;
    contentArea.scrollTop = 0;
    contentArea.innerHTML = '';
    try {
      if (!viewCache['otc']) viewCache['otc'] = await import('./views/otc.js');
      await viewCache['otc'].initConTab(contentArea, currentSession, 'mapa');
    } catch (err) {
      console.warn('[router] Error cargando otc_mapa:', err.message);
    }
    return;
  }

  // Limpiar vista anterior si tiene cleanup (ej. mapa cierra sus sheets)
  if (viewCache[currentTab]?.cleanup) {
    try { viewCache[currentTab].cleanup(); } catch {}
  }

  // Guardar contenido actual por si falla offline
  const prevContent = contentArea.innerHTML;
  const prevTab     = currentTab;

  currentTab = tabId;
  window.__router.currentTab = tabId;
  document.body.dataset.tab = tabId;

  // Revisión de vehículo del día (Cambios, Caracterización, Reclamos y la moto de Factibilidades). Sin ella se
  // muestra la revisión en lugar de la pantalla. Si no se puede comprobar
  // (sin señal, sin permiso), NO bloquea: ver js/revision_vehiculo.js.
  if (currentSession?.role === 'tecnico' && TABS_CON_REVISION.includes(tabId)) {
    try {
      const rv = await import('./revision_vehiculo.js');
      if (rv.areaConRevision(currentSession, tabId)) {
        const falta = await rv.faltaRevision(currentSession);
        if (currentTab !== tabId) return;
        if (falta) {
          contentArea.scrollTop = 0;
          rv.pantallaPendiente(contentArea, currentSession, () => {
            if (currentTab !== tabId) return;
            currentTab = null;
            navigateTo(tabId, true);
          });
          actualizarBotonRegreso();
          return;
        }
      }
    } catch (err) {
      console.warn('[router] revisión de vehículo:', err.message);
    }
  }

  // Solo limpiar si hay que cargar el módulo (no está en caché)
  if (!viewCache[tabId]) {
    contentArea.innerHTML = `
      <div style="padding:32px 20px;text-align:center">
        <div class="spinner" style="margin:0 auto 12px"></div>
        <p style="font-size:12px;color:var(--text-4)">Cargando…</p>
      </div>`;
  }

  try {
    if (!viewCache[tabId]) {
      try {
        viewCache[tabId] = await import(`./views/${tabId}.js`);
      } catch (errCarga) {
        // Con mala señal la descarga del módulo puede fallar y el navegador
        // recuerda ese fallo (volver a tocar no lo arregla). Un reintento
        // con otra dirección lo vuelve a pedir.
        console.warn(`[router] Reintentando '${tabId}':`, errCarga.message);
        await new Promise(r => setTimeout(r, 800));
        viewCache[tabId] = await import(`./views/${tabId}.js?r=${Date.now()}`);
      }
    }
    // Si el usuario navegó a otra vista mientras cargaba el módulo, abortar
    if (currentTab !== tabId) return;
    contentArea.scrollTop = 0;
    contentArea.innerHTML = '';
    viewCache[tabId].init(contentArea, currentSession);
    actualizarBotonRegreso();
  } catch (err) {
    console.warn(`[router] Vista '${tabId}' error:`, err.message);

    // Si es error de red/offline y había contenido previo, restaurarlo
    if (!navigator.onLine && prevContent) {
      currentTab = prevTab;
      window.__router.currentTab = prevTab;
      contentArea.innerHTML = prevContent;
      // Restaurar nav item activo
      document.querySelectorAll('.nav-item').forEach(el => {
        el.classList.toggle('active', el.dataset.tab === prevTab);
      });
      // Mostrar toast de offline
      const t = document.createElement('div');
      t.style.cssText = 'position:fixed;bottom:90px;left:50%;transform:translateX(-50%);background:#1f2937;color:#9ca3af;border:1px solid #374151;padding:10px 20px;border-radius:20px;font-size:12px;font-weight:600;z-index:9999;font-family:Outfit,sans-serif;white-space:nowrap';
      t.textContent = 'Sin señal — usando datos guardados';
      document.body.appendChild(t);
      setTimeout(() => t.remove(), 3000);
      return;
    }

    // No se pudo abrir (casi siempre, la descarga falló por la señal). Antes
    // decía "Módulo en desarrollo", que confundía.
    const detalle = String(err?.message || '').replace(/[<>&"]/g, '').slice(0, 160);
    contentArea.innerHTML = `
      <div class="dev-module anim-up" style="margin-top:16px">
        <div class="dev-title">No se pudo abrir esta pantalla</div>
        <p>Puede ser la señal. Revisa la conexión y toca Reintentar.</p>
        <button class="btn-primary" id="router-reintentar" style="margin-top:14px;width:auto;padding:0 22px">Reintentar</button>
        ${detalle ? `<p style="font-size:11px;color:var(--text-4);margin-top:12px;word-break:break-word">${detalle}</p>` : ''}
      </div>
    `;
    // Recargar limpia los módulos que el navegador recuerda como fallidos
    contentArea.querySelector('#router-reintentar').onclick = () => {
      try { sessionStorage.setItem('router_volver_a', tabId); } catch {}
      location.reload();
    };
  }
}

// Tema por área: el fondo, las tarjetas, el menú y los botones toman el color
// del área (ver "TEMA POR ÁREA" en styles.css). El técnico lleva siempre el de su
// área; la oficina, el del área que está viendo y azul en lo demás.
// Pantallas que piden la revisión de vehículo del día (según el área, ver revision_vehiculo.js)
const TABS_CON_REVISION = ['cambios', 'mapa', 'caracterizacion', 'caracterizacion_mapa', 'reclamos', 'ami', 'ami_mapa', 'factibilidades', 'factibilidades_mapa'];
const AREA_TECNICO = { CAMBIOS: 'cm', Caracterizacion: 'cr', AMI: 'am', Reclamos: 'rc', Factibilidades: 'fb', Mantenimiento: 'mn' };

const AREA_PANTALLA = {
  cambios: 'cm', mapa: 'cm', caracterizacion: 'cr', caracterizacion_mapa: 'cr', reclamos: 'rc',
  factibilidades: 'fb', factibilidades_mapa: 'fb', mantenimiento: 'mn', ami: 'am', ami_mapa: 'am',
};

export function aplicarTemaArea(tabId, ses) {
  const s = ses || currentSession || {};
  const area = (s.role === 'tecnico' ? AREA_TECNICO[s.asignacionActual?.area] : AREA_PANTALLA[tabId]) || null;
  if (area) document.body.dataset.area = area;
  else delete document.body.dataset.area;
  const meta = document.querySelector('meta[name="theme-color"]');
  // Los colores pasan suavemente (~0.6 s); la barra del teléfono toma el final.
  clearTimeout(aplicarTemaArea._t);
  aplicarTemaArea._t = setTimeout(() => {
    if (meta) meta.setAttribute('content', getComputedStyle(document.body).getPropertyValue('--tema-base').trim() || '#060912');
  }, 650);
}

// Menú lateral de la oficina en PC (rediseño): Revisiones, accesos directos a
// cada área, interruptor de modo claro y la tarjeta de la cuenta abajo.
function navExtrasOficina() {
  const AREAS_NAV = [['cambios', 'Cambios', '#2dd4bf'], ['caracterizacion', 'Caracterización', '#f87171'], ...(areaVisible('AMI') ? [['ami', 'AMI', '#a78bfa']] : []), ['reclamos', 'Reclamos SIGET', '#fbbf24'], ['factibilidades', 'Factibilidades', '#f472b6'], ['mantenimiento', 'Mantenimiento', '#fb923c']];
  return `
    <div class="nav-item solo-pc" data-tab="revisiones" onclick="window.__router.navigateTo('revisiones')">
      <div class="nav-ico">${getNavIcon('truck')}</div><span class="nav-lbl">Revisiones</span>
    </div>
    <div class="nav-grp solo-pc">Áreas</div>
    ${AREAS_NAV.map(([id, n, c]) => `<div class="nav-item nav-sub solo-pc" data-tab="${id}" onclick="window.__router.navigateTo('${id}')"><i class="nav-dot" style="background:${c}"></i><span class="nav-lbl">${n}</span></div>`).join('')}
    <div class="nav-pie solo-pc">
      <div class="nav-modo" role="switch" tabindex="0"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" width="16" height="16"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg><span>Modo claro</span><i></i></div>
      <div class="nav-yo" role="button" tabindex="0"><div class="nav-yo-av"></div><div><b></b><small></small></div></div>
    </div>`;
}

function buildNavbar(session) {
  const { role, asignacionActual } = session;
  const area = asignacionActual?.area || null;

  let configKey = role;
  if (role === 'tecnico') {
    configKey = esConsultaTransformadores(session) ? 'tecnico_transformadores'
              : area === 'CAMBIOS' ? 'tecnico_cambios'
              : area === 'Caracterizacion' ? 'tecnico_caracterizacion'
              : area === 'Reclamos' ? 'tecnico_reclamos'
              : area === 'AMI' ? 'tecnico_ami'
              : area === 'Factibilidades' ? 'tecnico_factibilidades'
              : area === 'Mantenimiento' ? 'tecnico_mantenimiento'
              : 'tecnico_none';
  }

  // NUNCA caer al menú de asistente si el rol es desconocido.
  // Antes: NAV_CONFIGS[configKey] || NAV_CONFIGS.asistente  -> un técnico con
  // la sesión incompleta terminaba viendo las pantallas de asistente.
  const items = NAV_CONFIGS[configKey];
  if (!items) {
    console.error('[router] Rol desconocido:', role, '- cerrando sesión');
    localStorage.removeItem('innova_session');
    window.location.replace('/STC-innova/login.html');
    return;
  }

  // Cápsula flotante: .navbar es el contenedor (con el margen inferior) y
  // .nav-pill la barra visible. Los mapas siguen midiendo .navbar.
  navbar.innerHTML = `<div class="nav-pill">${items.map(item => `
    <div class="nav-item${item.color ? ' ' + item.color : ''}"
         data-tab="${item.id}"
         onclick="window.__router.navigateTo('${item.id}')">
      <div class="nav-ico">
        ${getNavIcon(item.icon)}
        <span class="nav-badge" data-badge-for="${item.id}" style="display:none;position:absolute;top:-4px;right:6px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:#ef4444;color:#fff;font-size:10px;font-weight:800;line-height:16px;text-align:center;box-shadow:0 0 0 2px var(--nav-bg)"></span>
      </div>
      <span class="nav-lbl">${item.pcLabel ? `<span class="solo-cel">${item.label}</span><span class="solo-pc">${item.pcLabel}</span>` : item.label}</span>
    </div>
  `).join('')}${(role === 'admin' || role === 'asistente') ? navExtrasOficina() : ''}</div>`;
  if (role === 'admin' || role === 'asistente') {
    const yo = navbar.querySelector('.nav-yo');
    if (yo) {
      yo.querySelector('b').textContent = session.displayName || '';
      yo.querySelector('small').textContent = role === 'admin' ? 'Coordinadora' : 'Asistente';
      yo.querySelector('.nav-yo-av').textContent = String(session.displayName || '').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toUpperCase();
      yo.onclick = e => { e.stopPropagation(); document.getElementById('btn-cuenta')?.click(); };
    }
    const modo = navbar.querySelector('.nav-modo');
    if (modo) modo.onclick = () => document.getElementById('menu-modo')?.click();
  }
  // Repintar badges guardados (por si el listener ya tenía datos)
  if (window.__pintarBadgeSolicitudes) window.__pintarBadgeSolicitudes();
}
