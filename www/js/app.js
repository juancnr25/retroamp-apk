// JcMUsiC · Arranque
import { kvGet, requestPersist } from './db.js';
import { DEFAULT_DSP } from './engine.js';
import { parseYouTubeId } from './youtube.js';
import { $, NATIVE, Native, IOS_WEB, STANDALONE, settings, loadSettings, flushSettings, initServer, buzz, emit, clamp } from './core.js';
import { hydrateIcons, wireSheet, popLayer, layerCount } from './ui.js';
import { loadLibrary, scanDevice, addFiles, tracks, lib, info } from './library.js';
import { engine, player, restoreSession, initSystemControls, initIOS, audioRoute, togglePlay, seekTo, curTime, go, saveSession, peek } from './player.js';
import { wireSelection, wireOrder } from './views.js';
import { initPages, goPage, locateCurrent } from './pages.js';
import { initNow, isLocked, setLocked } from './now.js';
import { initSound, syncDspUI, afterDsp } from './sound.js';
import { initOnline, vp, vlib, ashellDownload } from './online.js';
import { applyTheme, wireSettings, autoUpdateClients, openSettings } from './settings.js';

function wireGlobal() {
  document.addEventListener('pointerdown', e => { if (e.target.closest('button, .sl, .switch, li.row')) buzz(8); }, { passive: true });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && layerCount() && !isLocked()) { popLayer(); return; }
    if (e.target.closest('input, textarea, select, .sl') || isLocked() || e.ctrlKey || e.metaKey || e.altKey || vp.open) return;
    const vol = d => { engine.update({ volume: clamp(engine.s.volume + d, 0, 1) }); afterDsp(true); };
    const map = { ' ': togglePlay, ArrowRight: () => seekTo(curTime() + 5), ArrowLeft: () => seekTo(curTime() - 5), ArrowUp: () => vol(0.05), ArrowDown: () => vol(-0.05), n: () => go(1), p: () => go(-1), '/': () => $('btnSearch').click() };
    if (e.key === ' ' && e.target.closest('button')) return;
    if (map[e.key]) { e.preventDefault(); map[e.key](); }
  });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });
  for (const id of ['sheetSound', 'sheetMenu', 'sheetSettings', 'sheetQueue', 'sheetOrder']) wireSheet($(id));
  // Botón Atrás de Android: cierra la capa de encima; sin capas abiertas, vuelve a Inicio y luego manda la app al fondo
  window.__jcBack = () => {
    if (isLocked()) return true;
    if (document.documentElement.classList.contains('sheet-open')) return popLayer();
    if (vp.back()) return true;
    if (popLayer()) return true;
    if (settings.page !== 'home') { goPage('home'); return true; }
    return false;
  };
  window.addEventListener('pagehide', flushSettings);
}

// Teclado de iOS: tapa la parte baja de la pantalla sin avisar al diseño
function wireKeyboard() {
  const vv = window.visualViewport; if (!vv) return;
  const fit = () => {
    const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    document.documentElement.style.setProperty('--kb', (kb > 80 ? kb : 0) + 'px');
    document.documentElement.classList.toggle('kb-open', kb > 80);
  };
  vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit);
}

async function init() {
  document.documentElement.classList.toggle('is-native', NATIVE);
  document.documentElement.classList.toggle('is-ios', IOS_WEB);
  document.documentElement.classList.toggle('is-standalone', IOS_WEB && STANDALONE);
  hydrateIcons();
  await loadSettings();
  document.documentElement.dataset.theme = settings.theme;
  const dsp = await kvGet('dsp', null);
  if (dsp) engine.s = { ...structuredClone(DEFAULT_DSP), ...dsp, eq: (dsp.eq || DEFAULT_DSP.eq).slice(0, 10) };
  // En iPhone manda el volumen de los botones del equipo
  if (IOS_WEB) { engine.s.volume = 1; initIOS(); wireKeyboard(); }
  await Promise.all([initServer(), loadLibrary(), document.fonts?.ready?.catch?.(() => {})]);
  initNow(); initSound(); initPages(); wireSelection(); wireOrder(); wireSettings(); wireGlobal(); initOnline(); initSystemControls();
  setLocked(false);
  applyTheme(); syncDspUI();
  await restoreSession();
  goPage(settings.page);
  document.documentElement.classList.add('ready');
  await vlib.load(); emit('libview', settings.libView);

  const qs = new URLSearchParams(location.search), shared = qs.get('url') || qs.get('text') || qs.get('title');
  if (shared) { history.replaceState(null, '', location.pathname); if (parseYouTubeId(shared)) { goPage('yt'); emit('ytsearch', shared); } }

  if (!NATIVE && 'serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) navigator.serviceWorker.register('sw.js').catch(() => {});
  autoUpdateClients();
  // Busca canciones nuevas sin molestar: solo si ya leíste antes la música del teléfono
  if (Native && [...tracks.values()].some(t => t.kind === 'device')) setTimeout(() => scanDevice(true), 2500);
}
$('btnSettings').onclick = openSettings;
init().catch(e => { console.error(e); document.documentElement.classList.add('ready'); document.body.insertAdjacentHTML('beforeend', `<pre class="crash">JcMUsiC no pudo iniciar: ${String(e && e.stack || e).replace(/</g, '&lt;')}</pre>`); });
window.__jc = { engine, player, tracks, lib, info, settings, peek, saveSession, audioRoute, ashell: ashellDownload, get vp() { return vp; }, goPage, locateCurrent };
