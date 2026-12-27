// JcMUsiC · En línea: radios en vivo, YouTube, descargas y videos
import { Tracks, Blobs, kvGet, kvSet, requestPersist } from './db.js';
import { parseYouTubeId } from './youtube.js';
import { VideoPlayer, VideoLibrary } from './video.js';
import { YtHome, DEFAULT_TOPICS } from './ythome.js';
import { $, esc, fmt, host, uid, toast, settings, saveSettings, on, Native, NATIVE, IS_IOS } from './core.js';
import { icon, hydrateIcons } from './ui.js';
import { menu, askText, confirmBox } from './dialogs.js';
import { tracks, info, changed, isFavStation, toggleStation } from './library.js';
import { cover } from './art.js';
import { pickList } from './views.js';
import { nav, hydrateSoon } from './pages.js';
import { player, playList, playNext, enqueue, pauseNow, radios, yt, ytn, ytCandidates, setRemoteHook, loadYtApi } from './player.js';
import { mergePeru } from './radio.js';

/* ================= Radio ================= */
let radioList = [], radioSearch = null, radioLoading = false;
export async function loadRadios(force = false) {
  if (radioLoading) return;
  if (!force && radioList.length) { renderRadios(); return; }
  const cached = await kvGet('radiosPE2', null);
  if (!force && cached && Date.now() - cached.at < 24 * 3600e3 && cached.list?.length) { radioList = cached.list; renderRadios(); return; }
  radioLoading = true;
  $('radioStatus').textContent = 'Cargando más radios del Perú…';
  // El directorio puede tardar: mientras tanto ya se puede poner una radio
  if (!radioList.length) { radioList = cached?.list?.length ? cached.list : mergePeru([]); renderRadios(true); }
  try {
    radioList = await radios.peru();
    if (radioList.length > 20) kvSet('radiosPE2', { at: Date.now(), list: radioList });   // la lista corta no se guarda: la próxima vez se intenta de nuevo
    // Las favoritas guardadas toman los enlaces actualizados
    let changed = false;
    settings.radioFavs = settings.radioFavs.map(f => { const n = radioList.find(x => x.uuid === f.uuid); if (n && (n.url !== f.url || n.md !== f.md)) { changed = true; return { ...f, url: n.url, md: n.md, alt: n.alt }; }
      // Guardada antes de que llegara el directorio: toma el identificador definitivo
      const m = !n && f.uuid?.startsWith('pe-') && radioList.find(x => x.title === f.title); if (m) { changed = true; return { ...f, ...m }; } return f; });
    if (changed) saveSettings();
  } catch (e) {
    if (cached?.list?.length) radioList = cached.list;
    $('radioStatus').textContent = 'Sin conexión con el directorio de radios. ' + (radioList.length ? 'Muestro la última lista guardada.' : 'Revisa tu internet y toca actualizar.');
  }
  radioLoading = false;
  renderRadios();
}
const isFav = isFavStation;
function stationsShown() {
  if (radioSearch) return radioSearch;
  const base = settings.radioFilter === 'fav' ? settings.radioFavs : radioList;
  const q = $('radioQuery').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!q) return base;
  return base.filter(s => `${s.title} ${s.artist}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q));
}
export function renderRadios(partial) {
  if (nav.page !== 'radio') return;
  const list = stationsShown();
  list.forEach(st => { if (!tracks.has(st.id)) tracks.set(st.id, st); });
  document.querySelectorAll('[data-rfilter]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.rfilter === settings.radioFilter && !radioSearch)));
  const cur = player.cur, curId = cur?.kind === 'radio' && !list.some(x => x.id === cur.id) ? list.find(x => x.title === cur.title)?.id : cur?.id;
  $('radios').innerHTML = list.length ? list.map(st => `
    <li class="row g${st.id === curId ? ' cur' : ''}" data-rid="${esc(st.id)}">
      ${cover(st)}
      <button class="hit"><span class="meta"><span class="tt">${esc(st.title)}</span><span class="ar">${esc(st.id === curId && st.now ? st.now : (st.artist || 'Perú'))}</span></span></button>
      <span class="d">${st.bitrate ? st.bitrate + ' kbps' : ''}</span>
      <button class="m${isFav(st.uuid) ? ' on' : ''}" data-fav aria-label="${isFav(st.uuid) ? 'Quitar de favoritas' : 'Agregar a favoritas'}">${icon(isFav(st.uuid) ? 'staron' : 'star')}</button>
    </li>`).join('')
    : `<li class="empty"><b>${settings.radioFilter === 'fav' && !radioSearch ? 'Sin radios favoritas' : 'Sin resultados'}</b>${settings.radioFilter === 'fav' && !radioSearch ? 'Toca la estrella de una radio para tenerla siempre a mano.' : 'Prueba con otro nombre o toca buscar para ampliar la búsqueda fuera del Perú.'}</li>`;
  hydrateSoon($('radios'));
  if (!radioLoading && !$('radioStatus').textContent.startsWith('Sin conexión')) {
    $('radioStatus').textContent = radioSearch ? `${list.length} radios encontradas` : settings.radioFilter === 'fav' ? `${list.length} favoritas` : `${list.length} radios del Perú`;
  }
}
// Al cambiar de radio o de tema solo se actualizan las filas: los logos ya cargados se quedan
function paintStations() {
  if (nav.page !== 'radio') return;
  const cur = player.cur;
  for (const li of $('radios').querySelectorAll('li[data-rid]')) {
    const st = tracks.get(li.dataset.rid), on = cur?.id === li.dataset.rid;
    if (!st || (!on && !li.classList.contains('cur'))) continue;
    li.classList.toggle('cur', on);
    li.querySelector('.ar').textContent = on && st.now ? st.now : (st.artist || 'Perú');
  }
}
export function playStation(id) {
  const ids = stationsShown().map(s => s.id);
  playList(ids, ids.indexOf(id), 'Radio');
}
/* ================= YouTube ================= */
let ytItems = [];
function ytMsg(t) { $('ytStatus').textContent = t; $('ytHomeStatus').textContent = t; }
function showYtSearch(on) {
  $('ytSearchView').hidden = !on;
  $('ytHome').hidden = on;
  if (!on) { $('ytQuery').value = ''; renderFeed(); if (!home.feed) loadHome(); }
}
export async function ytSearch(q) {
  if (!q) { showYtSearch(false); return; }
  showYtSearch(true);
  $('ytStatus').textContent = 'Buscando…';
  $('ytResults').innerHTML = '';
  const id = parseYouTubeId(q);
  if (id) { ytItems = [{ id, title: 'Video ' + id, author: 'Enlace pegado', duration: 0, thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg` }]; $('ytStatus').textContent = 'Enlace listo para reproducir'; renderYt(); return; }
  const errors = [];
  if (ytn) {
    try {
      const items = await ytn.search(q);
      if (items.length) { ytItems = items; $('ytStatus').textContent = `${items.length} resultados de YouTube`; renderYt(); return; }
      errors.push('directo: sin resultados');
    } catch (e) { errors.push('directo: ' + (e.message || e)); }
  }
  try {
    const r = await yt.search(q);
    ytItems = r.items;
    $('ytStatus').textContent = `${r.items.length} resultados · ${host(r.source)}`;
    renderYt();
  } catch (e) {
    errors.push(...(e.details || []));
    $('ytStatus').textContent = NATIVE
      ? 'YouTube no respondió. Revisa tu conexión o toca Ajustes, Probar YouTube directo.'
      : 'Sin respuesta. En la versión web configura tu servidor yt-dlp en Ajustes.';
    console.warn(errors);
  }
}
function renderYt() {
  $('ytResults').innerHTML = ytItems.map((x, i) => `
    <li data-i="${i}">
      <img src="${esc(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
      <div>
        <div class="tt">${esc(x.title)}</div>
        <div class="ar">${esc(x.author)}${x.duration ? ' · ' + fmt(x.duration) : ''}</div>
        <div class="acts">
          <button class="btn accent" data-act="play">${icon('play')}Escuchar</button>
          <button class="btn" data-act="watch">${icon('film')}Video</button>
          <button class="btn" data-act="more" aria-label="Más opciones">${icon('more')}</button>
        </div>
      </div>
    </li>`).join('');
}
function ytTrack(x) {
  const id = 'yt:' + x.id;
  return tracks.get(id) || { id, kind: 'yt', ytId: x.id, title: x.title, artist: x.author, duration: x.duration || 0, thumb: x.thumb, addedAt: Date.now() };
}
function ytPlay(x, items) {
  // La cola sigue con los demás resultados de la lista
  const list = (items || [x]).slice(0, 40).map(ytTrack);
  list.forEach(t => { if (!tracks.has(t.id)) tracks.set(t.id, t); });
  const ids = list.map(t => t.id);
  playList(ids, Math.max(0, ids.indexOf('yt:' + x.id)), 'YouTube');
}
const ytAddToList = x => { const t = ytTrack(x); tracks.set(t.id, t); pickList([t.id]); };
/* ================= iPhone / iPad: descargas con a-Shell ================= */
// La PWA copia "LINK CALIDAD" al portapapeles y abre el atajo YT_DOWNLOADER;
// ytdl.py (a-Shell) lo lee de ahí y guarda el archivo en Archivos → a-Shell → YT_DOWNLOADER.
let ashellPending = null;
export function ashellDownload(x, kind) {
  const q = kind === 'audio' ? 'mp3' : String(Math.min(1080, settings.vQuality || 720));
  const pedido = `https://youtu.be/${x.id} ${q}`;
  const name = (settings.ashellShortcut || 'YT_DOWNLOADER').trim();
  ashellPending = { kind, title: x.title || '', t: Date.now() };
  const abrir = () => { location.href = 'shortcuts://run-shortcut?name=' + encodeURIComponent(name) + '&input=text&text=' + encodeURIComponent(pedido); };
  (navigator.clipboard?.writeText(pedido) || Promise.reject()).then(abrir, abrir);
}
// Al volver de a-Shell, ofrece importar el MP3 a la biblioteca
function ashellReturnBanner() {
  if (!ashellPending || Date.now() - ashellPending.t > 30 * 60e3) return;
  let b = document.getElementById('ashellBanner');
  if (!b) {
    b = document.createElement('div');
    b.id = 'ashellBanner';
    b.className = 'ashell-banner';
    b.innerHTML = '<div><b></b><small></small></div><button class="btn accent" data-imp>Importar</button><button class="ibtn" data-x aria-label="Cerrar">✕</button>';
    document.body.appendChild(b);
    b.querySelector('[data-x]').onclick = () => { b.remove(); ashellPending = null; };
    b.querySelector('[data-imp]').onclick = () => { $('fileInput').click(); };
  }
  const audio = ashellPending.kind === 'audio';
  b.querySelector('b').textContent = audio ? '¿Terminó la descarga?' : 'Video descargado con a-Shell';
  b.querySelector('small').textContent = audio
    ? 'Toca Importar y elige el MP3 en a-Shell → YT_DOWNLOADER.'
    : 'Está en Archivos → a-Shell → YT_DOWNLOADER (o en Fotos).';
  b.querySelector('[data-imp]').classList.toggle('hidden', !audio);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') setTimeout(ashellReturnBanner, 400); });

export async function downloadYouTube(x) {
  if (!NATIVE && !settings.ytServer && IS_IOS) { ashellDownload(x, 'audio'); return; }
  if (!NATIVE && !settings.ytServer) { toast('Para guardar canciones de YouTube sin conexión necesitas la APK o tu servidor yt-dlp.', 5000); return; }
  toast('Descargando audio…', 60000);
  for await (const c of ytCandidates(x.id)) {
    try {
      const res = await fetch(c.url);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const total = +res.headers.get('content-length') || 0;
      const reader = res.body.getReader();
      const chunks = []; let got = 0, lastT = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); got += value.length;
        const now = Date.now();
        if (now - lastT > 400) { lastT = now; toast(`Descargando ${total ? Math.round(got / total * 100) + ' %' : (got / 1048576).toFixed(1) + ' MB'}`, 60000); }
      }
      if (got < 30000) throw new Error('respuesta demasiado pequeña');
      const ctype = (res.headers.get('content-type') || '').split(';')[0];
      const type = ctype.startsWith('audio/') ? ctype : (ctype.includes('webm') ? 'audio/webm' : 'audio/mp4');
      const blob = new Blob(chunks, { type });
      const id = 'loc:' + uid();
      const ext = type.includes('webm') ? 'webm' : type.includes('mpeg') ? 'mp3' : 'm4a';
      const title = (c.meta?.title && x.title.startsWith('Video ')) ? c.meta.title : x.title;
      const t = { id, kind: 'local', ytId: x.id, name: `${title}.${ext}`, ext, title, artist: (x.author === 'Enlace pegado' ? c.meta?.author : x.author) || '', album: 'YouTube',
        duration: x.duration || c.meta?.duration || 0, size: blob.size, mime: type, addedAt: Date.now(), hasCover: false, thumb: x.thumb };
      let cover = null;
      try { const r = await fetch(x.thumb, { mode: 'cors' }); if (r.ok) { cover = await r.blob(); t.hasCover = true; delete t.thumb; } } catch {}
      await Blobs.put({ id, blob, cover });
      await Tracks.put(t); tracks.set(id, t);
      changed();
      toast('Guardada en Biblioteca, YouTube: ' + title, 3500);
      requestPersist();
      return;
    } catch (e) { console.warn('descarga', c.source, e); }
  }
  toast('No se pudo descargar. Revisa Ajustes, YouTube.', 4500);
}

/* ---- Inicio de YouTube ---- */
export let home;
async function searchItems(q) {
  if (ytn) { try { const r = await ytn.search(q); if (r.length) return r; } catch {} }
  const r = await yt.search(q);
  return r.items || [];
}
function renderFeed() {
  if (!home) return;
  const topics = home.active();
  $('ytChips').innerHTML = [`<button class="chip-t" data-f="all" aria-selected="${home.filter === 'all'}">Para ti</button>`]
    .concat(topics.map(t => `<button class="chip-t" data-f="${esc(t.id)}" aria-selected="${home.filter === t.id}">${esc(t.name)}</button>`))
    .concat([`<button class="chip-t ic" data-f="edit" aria-label="Editar temas">${icon('edit')}</button>`, `<button class="chip-t ic" data-f="refresh" aria-label="Actualizar recomendaciones">${icon('refresh')}</button>`]).join('');
  const items = home.items || [];
  if (!items.length) {
    $('ytFeed').innerHTML = home.loading ? '<li class="empty"><b>Preparando tus recomendaciones…</b>Buscando videos de tus temas.</li>'
      : `<li class="empty"><b>Sin recomendaciones todavía</b>${NATIVE ? 'Revisa tu conexión y toca actualizar.' : 'En la versión web las recomendaciones necesitan tu servidor yt-dlp o las instancias públicas.'}</li>`;
    return;
  }
  $('ytFeed').innerHTML = items.map((x, i) => `
    <li data-i="${i}" class="card">
      <button class="thumb" data-act="watch" aria-label="Ver video">
        <img src="${esc(x.thumb || `https://i.ytimg.com/vi/${x.id}/mqdefault.jpg`)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.visibility='hidden'">
        ${x.duration ? `<span class="dur">${fmt(x.duration)}</span>` : ''}
      </button>
      <div class="info">
        <div class="tt">${esc(x.title)}</div>
        <div class="ar">${esc(x.author)}${x.topic ? ' · ' + esc(home.topicName(x.topic)) : ''}</div>
        <div class="acts">
          <button class="btn accent" data-act="watch">${icon('film')}Video</button>
          <button class="btn" data-act="play">${icon('play')}Escuchar</button>
          <button class="btn" data-act="more" aria-label="Más opciones">${icon('more')}</button>
        </div>
      </div>
    </li>`).join('');
}
async function loadHome(force = false) {
  if (!home) return;
  $('ytHomeStatus').textContent = force ? 'Actualizando recomendaciones…' : '';
  const p = home.load(force);
  renderFeed();
  try { await p; $('ytHomeStatus').textContent = ''; }
  catch (e) { $('ytHomeStatus').textContent = 'No se pudieron cargar las recomendaciones: ' + (e.message || e); }
  renderFeed();
}
function editTopics() {
  const topics = home.topics();
  menu('Temas del inicio', [
    ...topics.map(t => ({ icon: t.on ? 'check' : 'close', label: (t.on ? 'Mostrar: ' : 'Oculto: ') + t.name, sel: t.on,
      action: () => { t.on = !t.on; saveSettings(); home.filter = 'all'; loadHome(true); setTimeout(editTopics, 350); } })),
    { icon: 'plus', label: 'Agregar un tema', action: async () => {
      const name = await askText('Nombre del tema', 'Ej.: Fútbol, Cocina, Electrónica', '', 'Siguiente');
      if (!name) return;
      const words = await askText('Qué buscar para ' + name, 'Palabras separadas por coma: goles de la semana, resumen partidos', '', 'Agregar');
      if (!words) return;
      topics.push({ id: 'u' + Date.now().toString(36), name: name.trim().slice(0, 24), on: true, q: words.split(',').map(w => w.trim()).filter(Boolean) });
      saveSettings(); loadHome(true);
    } },
    ...topics.filter(t => !DEFAULT_TOPICS.some(d => d.id === t.id)).map(t => ({ icon: 'trash', label: 'Quitar ' + t.name, danger: true,
      action: () => { settings.ytTopics = topics.filter(x => x !== t); saveSettings(); home.filter = 'all'; loadHome(true); } })),
    { icon: 'refresh', label: 'Reiniciar lo aprendido', action: () => { settings.ytWeights = {}; settings.ytSeen = []; settings.ytHidden = []; settings.ytTopics = structuredClone(DEFAULT_TOPICS); saveSettings(); loadHome(true); toast('Recomendaciones reiniciadas', 1800); } },
  ]);
}

function ytMore(x, fromHome) {
  menu(x.title, [
    fromHome ? { icon: 'close', label: 'No me interesa', action: () => { home.hide(x); renderFeed(); toast('No verás más ese video', 1600); } } : null,
    { icon: 'playnext', label: 'Reproducir a continuación', action: () => { const t = ytTrack(x); tracks.set(t.id, t); playNext([t.id]); } },
    { icon: 'queue', label: 'Agregar al final de la cola', action: () => { const t = ytTrack(x); tracks.set(t.id, t); enqueue([t.id]); } },
    { icon: 'film', label: NATIVE ? 'Ver video sin anuncios' : 'Ver video', action: () => vp.openYouTube(x) },
    { icon: 'download', label: NATIVE ? `Descargar video (hasta ${settings.vQuality}p)` : IS_IOS ? `Descargar video con a-Shell (${Math.min(1080, settings.vQuality)}p)` : 'Descargar video (solo en la APK)',
      action: () => (!NATIVE && IS_IOS ? ashellDownload(x, 'video') : vlib.download(x)) },
    { icon: 'note', label: !NATIVE && IS_IOS && !settings.ytServer ? 'Descargar MP3 con a-Shell (sin anuncios y con EQ)' : 'Guardar solo el audio sin conexión', action: () => downloadYouTube(x) },
    { icon: 'listadd', label: 'Agregar a una lista', action: () => ytAddToList(x) },
  ]);
}

/* ================= Videos ================= */
export let vp, vlib;
let vidRenderT = 0;
export function renderVideos(fromProgress) {
  if (nav.page !== 'lib' || settings.libView !== 'videos' || !vlib) return;
  // El progreso llega varias veces por segundo: se redibuja como máximo cada 700 ms
  const now = Date.now();
  if (fromProgress && now - vidRenderT < 700) return;
  vidRenderT = now;
  vlib.render($('vidList'), $('vidStatus'));
}
let voiceInfo = null;
export async function ensureVoice() {
  if (!Native) return false;
  try {
    voiceInfo = await Native.ttsInit();
    const es = (voiceInfo.voices || []).filter(v => v.installed);
    if (!es.length) toast('Tu teléfono no tiene voz en español instalada. Ve a Ajustes de Android, Texto a voz, Motor de Google, Instalar datos de voz.', 7000);
    if (settings.dubVoice) await Native.ttsSetVoice({ name: settings.dubVoice });
    return true;
  } catch (e) {
    toast(e.message || 'No se pudo iniciar la voz del teléfono.', 6000);
    return false;
  }
}
export async function fillVoices() {
  const sel = $('sDubVoice');
  if (!Native) { sel.innerHTML = '<option value="">Solo en la APK</option>'; sel.disabled = true; return; }
  sel.innerHTML = '<option value="">Cargando voces…</option>';
  try {
    if (!voiceInfo) voiceInfo = await Native.ttsInit();
    const region = { US: 'EE. UU.', MX: 'México', 419: 'Latinoamérica', ES: 'España', AR: 'Argentina', CO: 'Colombia', CL: 'Chile', PE: 'Perú' };
    const vs = (voiceInfo.voices || []).filter(v => v.installed || v.network)
      .sort((a, b) => (/-ES$/.test(a.lang) - /-ES$/.test(b.lang)) || a.network - b.network || b.quality - a.quality);
    let n = 0;
    sel.innerHTML = '<option value="">Automática (español latino)</option>' + vs.map(v => {
      const reg = v.lang.split('-')[1] || '';
      n++;
      return `<option value="${esc(v.name)}">${esc((region[reg] || reg || 'Español') + ' · voz ' + n + (v.network ? ' · en línea' : '') + (v.quality >= 400 ? ' · alta calidad' : ''))}</option>`;
    }).join('');
    sel.value = settings.dubVoice || '';
    sel.disabled = false;
  } catch (e) { sel.innerHTML = `<option value="">${esc(e.message || 'Sin motor de voz')}</option>`; }
}

function initFeed() {
  home = new YtHome({
    search: searchItems, settings: () => settings, save: saveSettings, kvGet, kvSet, toast,
    artists: () => [...new Set([...tracks.values()].filter(t => t.kind !== 'radio').map(t => info(t).artist).filter(a => a && a.length > 1 && !/desconocido|unknown|enlace pegado/i.test(a)))],
  });
}
function initVideo() {
  vlib = new VideoLibrary({
    native: Native, ytn, kvGet, kvSet, settings: () => settings, toast, confirm: confirmBox, menu, fmt, esc, icon, ashell: IS_IOS && !NATIVE ? ashellDownload : null,
    onChange: fromProgress => renderVideos(fromProgress),
  });
  vp = new VideoPlayer({
    native: Native, ytn, settings: () => settings, save: saveSettings, toast, menu, fmt, esc, icon, hydrate: hydrateIcons, lib: vlib, ensureVoice, ytApi: loadYtApi, ashell: IS_IOS && !NATIVE ? ashellDownload : null,
    pauseMusic: () => { try { pauseNow(); } catch {} },
  });
  if (Native) Native.on('tts', ev => vp.dubber?.ttsEvent(ev));
  // Audífonos desconectados o botón de pausa con un video abierto: se pausa el video
  setRemoteHook(a => { if (!vp.open) return false; if (a === 'pause' || a === 'stop') { if (vp.want || vp.mode === 'embed') vp.pause(); } else if (a === 'play' && !vp.want) vp.play().catch(() => {}); return true; });
}

export function initOnline() {
  // Radio
  $('radioQuery').addEventListener('input', () => { radioSearch = null; renderRadios(); });
  $('radioForm').onsubmit = async e => {
    e.preventDefault(); $('radioQuery').blur();
    const q = $('radioQuery').value.trim();
    if (q.length < 2) { radioSearch = null; renderRadios(); return; }
    $('radioStatus').textContent = 'Buscando "' + q + '"…';
    try { radioSearch = await radios.search(q); } catch { radioSearch = null; $('radioStatus').textContent = 'Sin conexión con el directorio de radios.'; }
    renderRadios();
  };
  $('btnRadioReload').onclick = () => { radioSearch = null; $('radioQuery').value = ''; loadRadios(true); };
  document.querySelectorAll('[data-rfilter]').forEach(b => b.onclick = () => { settings.radioFilter = b.dataset.rfilter; radioSearch = null; saveSettings(); renderRadios(); });
  $('radios').addEventListener('click', e => {
    const li = e.target.closest('li[data-rid]'); if (!li) return;
    if (e.target.closest('[data-fav]')) { toggleStation(li.dataset.rid); return; }
    playStation(li.dataset.rid);
  });

  $('ytForm').onsubmit = e => { e.preventDefault(); $('ytQuery').blur(); ytSearch($('ytQuery').value.trim()); };
  $('ytResults').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const x = ytItems[+b.closest('li').dataset.i]; if (!x) return;
    if (b.dataset.act === 'play') ytPlay(x, ytItems);
    else if (b.dataset.act === 'watch') vp.openYouTube(x);
    else ytMore(x);
  });
  $('ytFeed').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const x = home.items[+b.closest('li').dataset.i]; if (!x) return;
    if (b.dataset.act === 'watch') { home.learn(x, 1); vp.openYouTube(x); }
    else if (b.dataset.act === 'play') { home.learn(x, 1); ytPlay(x, home.items); }
    else ytMore(x, true);
  });
  $('ytChips').addEventListener('click', e => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    const f = b.dataset.f;
    if (f === 'edit') return editTopics();
    if (f === 'refresh') return loadHome(true);
    home.setFilter(f); renderFeed(); $('pgYt').scrollTop = 0;
  });
  $('ytBackHome').onclick = () => showYtSearch(false);
  $('vidList').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const li = b.closest('li');
    if (li.dataset.job) { vlib.cancel(li.dataset.job); return; }
    const it = vlib.items[+li.dataset.v]; if (!it) return;
    if (b.dataset.act === 'watch') vp.openLocal(it);
    else menu(it.title, [
      { icon: 'play', label: 'Ver', action: () => vp.openLocal(it) },
      { icon: 'info', label: [it.quality, it.size ? (it.size / 1048576).toFixed(0) + ' MB' : '', 'Películas/JcMUsiC'].filter(Boolean).join(' · '), action: () => {} },
      { icon: 'trash', label: 'Borrar del teléfono', danger: true, action: () => vlib.remove(it) },
    ]);
  });


  on('page', p => { if (p === 'radio') loadRadios(); if (p === 'yt' && !$('ytHome').hidden) { renderFeed(); if (!home.feed && !home.loading) loadHome(); } });
  on('libview', v => { if (v === 'videos') renderVideos(); });
  on('track', paintStations); on('radios', renderRadios);
  on('ytmsg', ytMsg); on('radioerror', m => { $('radioStatus').textContent = m; });
  on('ytsearch', q => { $('ytQuery').value = q; ytSearch(q); });
  on('radiosearch', q => { $('radioQuery').value = q; $('radioForm').requestSubmit(); });
  on('offline', t => downloadYouTube({ id: t.ytId, title: t.title, author: t.artist, duration: t.duration, thumb: t.thumb }));
  on('watch', t => vp.openYouTube({ id: t.ytId, title: info(t).title, author: info(t).artist, duration: t.duration, thumb: t.thumb }));
  on('imported', () => { ashellPending = null; document.getElementById('ashellBanner')?.remove(); });
  initVideo(); initFeed();
}
