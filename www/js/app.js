// JcMUsiC 2.0 · Aplicación principal (antes RetroAmp)
import { Tracks, Blobs, Playlists, kvGet, kvSet, storageInfo, requestPersist } from './db.js';
import { AudioEngine, EQ_FREQS, EQ_LABELS, PRESETS, DEFAULT_DSP } from './engine.js';
import { readTags, probeDuration } from './meta.js';
import { transcode, loadFFmpeg, isCached, isLoaded, RARE_EXT } from './decoder.js';
import { YouTube, DEFAULT_PIPED, DEFAULT_INVIDIOUS, parseYouTubeId } from './youtube.js';
import { NativeYouTube, BUILTIN_CONFIG, nativeAvailable, proxied } from './ytnative.js';
import { Radios, radioSources } from './radio.js';
import { icon, hydrateIcons, Slider, openSheet, closeSheet, wireSheet, drawSevenSeg, vibrate } from './ui.js';
import { VideoPlayer, VideoLibrary, pickFormats, captionInfo, loadSubs } from './video.js';
import { YtHome, DEFAULT_TOPICS } from './ythome.js';

const VERSION = window.RETROAMP_VERSION || '2.3.0';
const $ = id => document.getElementById(id);
const Cap = window.Capacitor;
const NATIVE = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
const Native = NATIVE && typeof Cap.nativePromise === 'function' ? {
  scan: () => Cap.nativePromise('RetroNative', 'scan', {}),
  startService: o => Cap.nativePromise('RetroNative', 'startService', o || {}),
  stopService: () => Cap.nativePromise('RetroNative', 'stopService', {}),
  ttsInit: () => Cap.nativePromise('RetroNative', 'ttsInit', {}),
  ttsSetVoice: o => Cap.nativePromise('RetroNative', 'ttsSetVoice', o),
  ttsSpeak: o => Cap.nativePromise('RetroNative', 'ttsSpeak', o),
  ttsStop: () => Cap.nativePromise('RetroNative', 'ttsStop', {}),
  dlStart: o => Cap.nativePromise('RetroNative', 'dlStart', o),
  dlCancel: o => Cap.nativePromise('RetroNative', 'dlCancel', o),
  mediaDelete: o => Cap.nativePromise('RetroNative', 'mediaDelete', o),
  mediaExists: o => Cap.nativePromise('RetroNative', 'mediaExists', o),
  fullscreen: o => Cap.nativePromise('RetroNative', 'fullscreen', o),
  keepAwake: o => Cap.nativePromise('RetroNative', 'keepAwake', o),
  serverInfo: () => Cap.nativePromise('RetroNative', 'serverInfo', {}),
  ytdlpInfo: o => Cap.nativePromise('RetroNative', 'ytdlpInfo', o),
  ytdlpStatus: () => Cap.nativePromise('RetroNative', 'ytdlpStatus', {}),
  ytdlpUpdate: o => Cap.nativePromise('RetroNative', 'ytdlpUpdate', o || {}),
  on: (ev, cb) => { try { Cap.addListener('RetroNative', ev, cb); } catch (e) { console.warn('listener', ev, e); } },
} : null;

const DEFAULT_SETTINGS = {
  theme: 'dark', haptics: true, resume: true,
  ytServer: '', ytPriority: 'server', ytFormat: 'opus', usePublic: !NATIVE,
  pipedList: DEFAULT_PIPED, invList: DEFAULT_INVIDIOUS,
  clientsUrl: 'https://raw.githubusercontent.com/juancnr25/retroamp-apk/main/yt-clients.json',
  ytClients: null, ytClientsAt: 0, visitor: null, visitorAt: 0,
  vizMode: 0, customPresets: {}, libSort: 'added', remain: false, tab: 'lib',
  ytPreload: true, radioFavs: [], radioFilter: 'all', radioGood: {}, libView: 'music',
  ashellShortcut: 'YT_DOWNLOADER', ashellAudio: 'mp3',
  vQuality: 1080, vSubs: 'auto', dubAuto: true, dubYtTrack: true, dubVoice: '', dubRate: 1, dubOrig: 15,
  ytTopics: null, ytWeights: {}, ytSeen: [], ytHidden: [], libLift: 0,
};

let settings = structuredClone(DEFAULT_SETTINGS);
const audio = $('audio');
const engine = new AudioEngine(audio);
const yt = new YouTube(() => settings);
const ytn = nativeAvailable() ? new NativeYouTube(
  () => (settings.ytClients && Array.isArray(settings.ytClients.clients)) ? settings.ytClients : BUILTIN_CONFIG,
  v => { settings.visitor = v; settings.visitorAt = Date.now(); saveSettings(); },
  () => (settings.visitor && Date.now() - settings.visitorAt < 6 * 3600e3) ? settings.visitor : null,
  // Motor principal: yt-dlp + QuickJS dentro de la APK
  Native ? async (id, clients) => JSON.parse((await Native.ytdlpInfo({ id, clients: clients || '' })).json) : null,
) : null;

const radios = new Radios();
const tracks = new Map();
let playlists = [];
const player = { list: [], order: [], pos: -1, shuffle: false, repeat: 0, cur: null, objUrl: null, coverUrl: null, kbps: 0, token: 0, loading: false, buffering: false, stopped: false, raw: false, embed: false };
const view = { tab: 'lib', plId: null };
let viewIds = [];
let locked = false;

/* ================= Utilidades ================= */
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const extOf = n => ((n || '').split('.').pop() || '').toLowerCase();
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
const host = u => { try { return new URL(u).host; } catch { return u; } };
const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav', webm: 'audio/webm', weba: 'audio/webm' };
const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

let toastT;
function toast(msg, ms = 2800) {
  const t = $('toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, ms);
}
const buzz = (ms = 8) => vibrate(settings.haptics, ms);
const saveSettings = () => kvSet('settings', settings);
let dspSaveT;
const saveDsp = () => { clearTimeout(dspSaveT); dspSaveT = setTimeout(() => kvSet('dsp', engine.s), 300); };

/* ================= Menús y diálogos ================= */
function menu(title, items) {
  $('menuTitle').textContent = title;
  const body = $('menuBody');
  body.innerHTML = '';
  for (const it of items) {
    if (!it) continue;
    const b = document.createElement('button');
    b.className = 'mi' + (it.danger ? ' danger' : '') + (it.sel ? ' sel' : '');
    b.innerHTML = icon(it.icon || 'check') + `<span>${esc(it.label)}</span>`;
    b.onclick = () => { closeSheet($('sheetMenu')); setTimeout(() => it.action(), 30); };
    body.appendChild(b);
  }
  openSheet($('sheetMenu'));
}
function askText(title, placeholder = '', value = '', okLabel = 'Guardar') {
  return new Promise(resolve => {
    let done = false;
    $('menuTitle').textContent = title;
    const body = $('menuBody');
    body.innerHTML = '';
    const inp = document.createElement('input');
    inp.className = 'input'; inp.placeholder = placeholder; inp.value = value;
    const ok = document.createElement('button'); ok.className = 'btn accent'; ok.textContent = okLabel;
    const finish = v => { if (done) return; done = true; resolve(v); };
    ok.onclick = () => { const v = inp.value.trim() || null; finish(v); closeSheet($('sheetMenu')); };
    inp.onkeydown = e => { if (e.key === 'Enter') ok.click(); };
    body.append(inp, ok);
    openSheet($('sheetMenu'), () => finish(null));
    setTimeout(() => inp.focus(), 280);
  });
}
function confirmBox(title, msg, okLabel) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    $('menuTitle').textContent = title;
    const body = $('menuBody');
    body.innerHTML = `<p>${esc(msg)}</p>`;
    const ok = document.createElement('button'); ok.className = 'mi danger'; ok.innerHTML = icon('trash') + `<span>${esc(okLabel)}</span>`;
    const no = document.createElement('button'); no.className = 'mi'; no.innerHTML = icon('close') + '<span>Cancelar</span>';
    ok.onclick = () => { finish(true); closeSheet($('sheetMenu')); };
    no.onclick = () => { finish(false); closeSheet($('sheetMenu')); };
    body.append(ok, no);
    openSheet($('sheetMenu'), () => finish(false));
  });
}

/* ================= Tema ================= */
const THEMES = ['dark', 'light', 'neon'];
const THEME_NAME = { dark: 'Grafito', light: 'Blanco', neon: 'Verde neón' };
function applyTheme() {
  document.documentElement.dataset.theme = settings.theme;
  document.querySelector('meta[name=theme-color]').setAttribute('content', { dark: '#1a1d23', light: '#e9ebef', neon: '#050806' }[settings.theme]);
  document.querySelectorAll('[data-theme-set]').forEach(b => b.classList.toggle('active', b.dataset.themeSet === settings.theme));
  vizColors = null; lastTimeText = '';
  updateTime(true); drawCurve(); drawViz(performance.now(), true);
}

/* ================= Sonido: ecualizador y efectos ================= */
const eqSliders = [];
let preampSlider;
function buildEq() {
  const box = $('eqSliders');
  box.innerHTML = '';
  const col = (label, get, set) => {
    const c = document.createElement('div'); c.className = 'eq-col';
    const v = document.createElement('div'); v.className = 'eq-val';
    const s = document.createElement('div');
    const l = document.createElement('div'); l.className = 'eq-lbl'; l.textContent = label;
    c.append(v, s, l); box.appendChild(c);
    const showV = x => { v.textContent = (x > 0 ? '+' : '') + (Math.round(x * 2) / 2); };
    const sl = new Slider(s, {
      orientation: 'v', min: -12, max: 12, step: 0.5, value: get(), def: 0, zero: 0, label: label + ' dB',
      format: x => (x > 0 ? '+' : '') + x + ' dB',
      onInput: x => { set(x); showV(x); afterDsp(false); }, onCommit: () => afterDsp(true),
    });
    sl.showV = showV; showV(get());
    return sl;
  };
  preampSlider = col('Pre', () => engine.s.preamp, x => engine.update({ preamp: x }));
  const sep = document.createElement('div'); sep.className = 'eq-sep'; box.appendChild(sep);
  EQ_FREQS.forEach((f, i) => eqSliders.push(col(EQ_LABELS[i].replace('K', 'k'), () => engine.s.eq[i], x => engine.setBand(i, x))));
}

const fx = {};
function buildFx() {
  const box = $('fxSliders');
  const row = (key, label, o) => {
    const r = document.createElement('div'); r.className = 'fx-row';
    const sp = document.createElement('span'); sp.textContent = label;
    const s = document.createElement('div');
    const out = document.createElement('output');
    r.append(sp, s, out); box.appendChild(r);
    fx[key] = new Slider(s, { ...o, label, onInput: v => { o.apply(v); out.textContent = o.format(v); afterDsp(false); }, onCommit: () => afterDsp(true) });
    fx[key].out = out; out.textContent = o.format(o.value);
  };
  const s = engine.s;
  const db = v => (v > 0 ? '+' : '') + v + ' dB';
  row('bass', 'Graves', { min: -12, max: 12, step: 0.5, value: s.bass, def: 0, zero: 0, format: db, apply: v => engine.update({ bass: v }) });
  row('treble', 'Agudos', { min: -12, max: 12, step: 0.5, value: s.treble, def: 0, zero: 0, format: db, apply: v => engine.update({ treble: v }) });
  row('width', 'Estéreo', { min: 0, max: 200, step: 5, value: Math.round(s.width * 100), def: 100, zero: 100, format: v => v + ' %', apply: v => engine.update({ width: v / 100 }) });
  row('revMix', 'Reverb', { min: 0, max: 100, step: 1, value: Math.round(s.reverbMix * 100), def: 0, format: v => v + ' %', apply: v => engine.update({ reverbMix: v / 100 }) });
  row('revSize', 'Sala', { min: 0.5, max: 6, step: 0.1, value: s.reverbSize, def: 2.2, format: v => (+v).toFixed(1) + ' s', apply: v => engine.update({ reverbSize: v }) });

  const vb = $('volSliders');
  const vrow = (key, label, o) => {
    const r = document.createElement('div'); r.className = 'fx-row';
    const sp = document.createElement('span'); sp.textContent = label;
    const sd = document.createElement('div'); const out = document.createElement('output');
    r.append(sp, sd, out); vb.appendChild(r);
    fx[key] = new Slider(sd, { ...o, label, onInput: v => { o.apply(v); out.textContent = o.format(v); afterDsp(false); }, onCommit: () => afterDsp(true) });
    fx[key].out = out; out.textContent = o.format(o.value);
  };
  vrow('volume', 'Volumen', { min: 0, max: 100, step: 1, value: Math.round(s.volume * 100), def: 80, format: v => v + ' %', apply: v => { engine.update({ volume: v / 100 }); rawAudio.volume = Math.pow(v / 100, 2); if (player.embed) { try { ytp.setVolume(v); } catch {} } } });
  vrow('balance', 'Balance', { min: -100, max: 100, step: 1, value: Math.round(s.balance * 100), def: 0, zero: 0, format: v => v === 0 ? 'Centro' : (v < 0 ? 'I ' + -v : 'D ' + v), apply: v => engine.update({ balance: v / 100 }) });
}

function renderPresets() {
  const box = $('presets');
  const all = { ...PRESETS, ...settings.customPresets };
  box.innerHTML = Object.keys(all).map(n => `<button class="pchip${engine.s.preset === n ? ' on' : ''}" data-preset="${esc(n)}">${esc(n)}</button>`).join('') +
    '<button class="pchip add" data-preset-add>Guardar actual</button>';
}

function syncDspUI() {
  const s = engine.s;
  $('eqOn').checked = s.eqOn; $('eqAuto').checked = s.autoHeadroom;
  $('fxLoud').checked = s.loudness; $('fxLim').checked = s.limiter; $('fxPure').checked = s.pure;
  eqSliders.forEach((sl, i) => { sl.set(s.eq[i]); sl.showV(s.eq[i]); });
  if (preampSlider) { preampSlider.set(s.preamp); preampSlider.showV(s.preamp); }
  const setFx = (k, v) => { if (fx[k]) { fx[k].set(v); fx[k].out.textContent = fx[k].o.format(fx[k].value); } };
  setFx('bass', s.bass); setFx('treble', s.treble); setFx('width', Math.round(s.width * 100));
  setFx('revMix', Math.round(s.reverbMix * 100)); setFx('revSize', s.reverbSize);
  setFx('volume', Math.round(s.volume * 100)); setFx('balance', Math.round(s.balance * 100));
  const active = !s.pure && ((s.eqOn && s.eq.some(v => v)) || s.bass || s.treble || s.loudness || s.width !== 1 || s.reverbMix > 0 || s.preamp);
  $('flagDsp').classList.toggle('on', !!active);
  $('flagStereo').textContent = s.width === 0 && !s.pure ? 'Mono' : 'Estéreo';
  $('soundSub').textContent = s.pure ? 'Modo puro' : !s.eqOn ? 'Ecualizador apagado' : (s.preset || 'Personalizado');
  $('volSub').textContent = Math.round(s.volume * 100) + ' %';
  $('volIcon').innerHTML = icon(s.volume === 0 ? 'mute' : 'volume');
  drawCurve();
}
function afterDsp(commit) {
  syncChipsOnly();
  drawCurve();
  if (commit) { syncDspUI(); renderPresets(); saveDsp(); }
}
function syncChipsOnly() {
  const s = engine.s;
  $('volSub').textContent = Math.round(s.volume * 100) + ' %';
  $('soundSub').textContent = s.pure ? 'Modo puro' : !s.eqOn ? 'Ecualizador apagado' : (s.preset || 'Personalizado');
}

// Curva calculada con filtros espejo (no requiere tocar el audio real)
let mirror = null;
const curveFreqs = new Float32Array(200).map((_, i) => 20 * Math.pow(1000, i / 199));
function getMirror() {
  if (mirror) return mirror;
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  const c = new OAC(1, 128, 48000);
  const mk = (type, f) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; return b; };
  mirror = {
    eq: EQ_FREQS.map((f, i) => { const b = mk(i === 0 ? 'lowshelf' : i === 9 ? 'highshelf' : 'peaking', f); b.Q.value = 1.05; return b; }),
    bass: mk('lowshelf', 110), treble: mk('highshelf', 7500),
  };
  return mirror;
}
function drawCurve() {
  const cv = $('eqCurve');
  if (!cv.clientWidth) return;
  const dpr = devicePixelRatio || 1;
  const w = cv.width = Math.round(cv.clientWidth * dpr), h = cv.height = Math.round(cv.clientHeight * dpr);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  const vfd = cssVar('--vfd');
  g.strokeStyle = cssVar('--vfd-dim'); g.lineWidth = 1 * dpr;
  for (const db of [-12, -6, 0, 6, 12]) { const y = h / 2 - db / 15 * (h / 2 - 6 * dpr); g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
  const m = getMirror(); if (!m) return;
  const s = engine.s;
  m.eq.forEach((b, i) => { b.gain.value = s.eqOn && !s.pure ? s.eq[i] : 0; });
  m.bass.gain.value = s.pure ? 0 : s.bass; m.treble.gain.value = s.pure ? 0 : s.treble;
  const n = curveFreqs.length, mag = new Float32Array(n), ph = new Float32Array(n), tot = new Float32Array(n).fill(1);
  for (const f of [...m.eq, m.bass, m.treble]) { f.getFrequencyResponse(curveFreqs, mag, ph); for (let i = 0; i < n; i++) tot[i] *= mag[i]; }
  const pre = s.pure ? 0 : s.preamp + engine.headroomDb();
  const pts = [];
  for (let i = 0; i < n; i++) {
    const db = 20 * Math.log10(tot[i]) + pre;
    pts.push([i / (n - 1) * w, h / 2 - clamp(db / 15, -1, 1) * (h / 2 - 6 * dpr)]);
  }
  const grad = g.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, cssVar('--vfd-mid')); grad.addColorStop(1, 'transparent');
  g.beginPath(); g.moveTo(0, h / 2); pts.forEach(([x, y]) => g.lineTo(x, y)); g.lineTo(w, h / 2); g.closePath();
  g.globalAlpha = .35; g.fillStyle = grad; g.fill(); g.globalAlpha = 1;
  g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
  g.strokeStyle = vfd; g.lineWidth = 2 * dpr; g.shadowColor = cssVar('--vfd-glow'); g.shadowBlur = 6 * dpr; g.stroke(); g.shadowBlur = 0;
}

function wireSound() {
  $('btnSound').onclick = () => { openSheet($('sheetSound')); requestAnimationFrame(() => { drawCurve(); }); };
  $('btnVolume').onclick = () => openSheet($('sheetVolume'));
  document.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => {
    document.querySelectorAll('[data-sound]').forEach(x => x.setAttribute('aria-selected', String(x === b)));
    $('soundEq').hidden = b.dataset.sound !== 'eq'; $('soundFx').hidden = b.dataset.sound !== 'fx';
    if (b.dataset.sound === 'eq') drawCurve();
  });
  $('eqOn').onchange = e => { engine.update({ eqOn: e.target.checked }); afterDsp(true); };
  $('eqAuto').onchange = e => { engine.update({ autoHeadroom: e.target.checked }); afterDsp(true); };
  $('fxLoud').onchange = e => { engine.update({ loudness: e.target.checked }); afterDsp(true); };
  $('fxLim').onchange = e => { engine.update({ limiter: e.target.checked }); afterDsp(true); };
  $('fxPure').onchange = e => { engine.update({ pure: e.target.checked }); afterDsp(true); };
  $('fxReset').onclick = () => {
    const keep = { volume: engine.s.volume, eq: engine.s.eq, preamp: engine.s.preamp, eqOn: engine.s.eqOn, preset: engine.s.preset, autoHeadroom: engine.s.autoHeadroom };
    engine.update({ ...structuredClone(DEFAULT_DSP), ...keep }); afterDsp(true); toast('Efectos restablecidos');
  };
  $('presets').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.hasAttribute('data-preset-add')) {
      const name = await askText('Guardar ajuste del ecualizador', 'Nombre, por ejemplo Auto');
      if (!name) return;
      settings.customPresets[name] = [...engine.s.eq, engine.s.preamp];
      engine.s.preset = name; saveSettings(); afterDsp(true); toast('Ajuste guardado: ' + name);
      return;
    }
    const name = b.dataset.preset;
    const vals = PRESETS[name] || settings.customPresets[name];
    if (!vals) return;
    engine.update({ eq: [...vals.slice(0, 10)], preamp: vals[10] ?? 0, preset: name, eqOn: true });
    afterDsp(true);
  });
  // Mantener presionado un ajuste propio lo borra
  let lp;
  $('presets').addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-preset]'); if (!b || !(b.dataset.preset in settings.customPresets)) return;
    lp = setTimeout(async () => {
      buzz(20);
      if (await confirmBox('Borrar ajuste', `Se borrará el ajuste "${b.dataset.preset}".`, 'Borrar')) { delete settings.customPresets[b.dataset.preset]; saveSettings(); renderPresets(); }
    }, 650);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach(ev => $('presets').addEventListener(ev, () => clearTimeout(lp)));
}

/* ================= Biblioteca y listas ================= */
async function loadLibrary() {
  const all = await Tracks.getAll();
  tracks.clear();
  all.forEach(t => tracks.set(t.id, t));
  playlists = (await Playlists.getAll()).sort((a, b) => a.created - b.created);
}
// La biblioteca se divide en tres vistas: tu música (importada y del teléfono), lo descargado de YouTube y tus radios favoritas
const LIB_FILTER = {
  music: t => (t.kind === 'local' && !t.ytId) || t.kind === 'device',
  yt: t => t.kind === 'local' && !!t.ytId,
};
function favStations() {
  return settings.radioFavs.map(f => { const st = { kind: 'radio', ...f, id: f.id || 'radio:' + f.uuid }; if (!tracks.has(st.id)) tracks.set(st.id, st); return tracks.get(st.id); });
}
function libCounts() {
  let music = 0, yt = 0;
  for (const t of tracks.values()) { if (LIB_FILTER.music(t)) music++; else if (LIB_FILTER.yt(t)) yt++; }
  return { music, yt, radios: settings.radioFavs.length };
}
function libraryIds(sortKey = settings.libSort, libView = settings.libView) {
  if (libView === 'radios') return favStations().map(t => t.id);
  const keep = LIB_FILTER[libView] || LIB_FILTER.music;
  const arr = [...tracks.values()].filter(keep);
  const cmp = {
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
    title: (a, b) => (a.title || '').localeCompare(b.title || '', 'es'),
    artist: (a, b) => (a.artist || '').localeCompare(b.artist || '', 'es') || (a.title || '').localeCompare(b.title || '', 'es'),
    duration: (a, b) => (a.duration || 0) - (b.duration || 0),
  }[sortKey] || (() => 0);
  return arr.sort(cmp).map(t => t.id);
}
const curPlaylist = () => view.tab === 'lists' && view.plId ? playlists.find(p => p.id === view.plId) : null;
function currentIds() {
  const pl = curPlaylist();
  if (pl) return pl.trackIds.filter(id => tracks.has(id));
  return libraryIds();
}

function setTab(tab) {
  view.tab = tab; settings.tab = tab; saveSettings();
  const idx = ['lib', 'lists', 'radio', 'yt', 'vid'].indexOf(tab);
  document.querySelectorAll('.tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $('tabInk').style.transform = `translateX(${idx * 100}%)`;
  const showTracks = tab === 'lib' || (tab === 'lists' && view.plId);
  $('paneTracks').hidden = !showTracks;
  $('paneLists').hidden = !(tab === 'lists' && !view.plId);
  $('paneYt').hidden = tab !== 'yt';
  $('paneRadio').hidden = tab !== 'radio';
  $('paneVid').hidden = tab !== 'vid';
  if (tab === 'radio') loadRadios();
  if (tab === 'vid') renderVideos();
  if (tab === 'yt' && !$('ytHome').hidden) { renderHome(); if (!home.feed && !home.loading) loadHome(); }
  $('listHead').hidden = !(tab === 'lists' && view.plId);
  if (showTracks) renderTracks(); else if (tab === 'lists') renderLists();
}

function renderLibSeg() {
  const seg = $('libSeg');
  const show = view.tab === 'lib';
  seg.hidden = !show;
  if (!show) return;
  const c = libCounts();
  seg.querySelectorAll('[data-lib]').forEach(b => {
    b.setAttribute('aria-selected', String(b.dataset.lib === settings.libView));
    b.querySelector('small').textContent = c[b.dataset.lib] || '';
  });
}
function renderTracks() {
  renderLibSeg();
  const ul = $('tracks');
  const q = $('filter').value.trim().toLowerCase();
  const ids = currentIds();
  viewIds = ids;
  const pl = curPlaylist();
  if (pl) $('listTitle').textContent = pl.name;
  const curId = player.cur?.id;
  let total = 0;
  const rows = [];
  ids.forEach((id, i) => {
    const t = tracks.get(id); if (!t) return;
    total += t.duration || 0;
    const hay = `${t.title} ${t.artist} ${t.album}`.toLowerCase();
    if (q && !hay.includes(q)) return;
    const isCur = id === curId;
    const live = t.kind === 'radio';
    const badge = t.kind === 'yt' ? '<span class="badge">En línea</span>' : '';
    const sub = live ? (isCur && t.now ? t.now : (t.artist || 'Radio en vivo')) : (t.artist || t.album || (t.kind === 'device' ? 'Teléfono' : 'Artista desconocido'));
    rows.push(`<li class="trk${isCur ? ' cur' : ''}" data-id="${esc(id)}">
      <span class="n">${isCur ? '<span class="eqmini"><i></i><i></i><i></i></span>' : live ? icon('radio') : i + 1}</span>
      <div class="meta"><div class="tt">${esc(t.title || t.name || id)}${badge}</div><div class="ar">${esc(sub)}</div></div>
      <span class="d">${live ? 'En vivo' : t.duration ? fmt(t.duration) : ''}</span>
      <button class="m" data-menu aria-label="Opciones">${icon('more')}</button></li>`);
  });
  if (!rows.length) {
    const lv = settings.libView;
    let empty;
    if (ids.length) empty = '<li class="empty">Nada coincide con la búsqueda.</li>';
    else if (pl) empty = '<li class="empty"><b>Lista vacía</b>Agrega pistas desde la biblioteca con el botón de opciones de cada canción, o desde YouTube.</li>';
    else if (lv === 'yt') empty = `<li class="empty"><b>Sin descargas de YouTube</b>En la pestaña YouTube toca el botón de descarga de un video. Lo guardado aquí suena sin internet.</li>`;
    else if (lv === 'radios') empty = `<li class="empty"><b>Sin radios favoritas</b>En la pestaña Radio toca la estrella de tus emisoras para tenerlas aquí.</li>`;
    else empty = `<li class="empty"><b>Tu música está vacía</b>${NATIVE ? 'Escanea la música del teléfono o elige archivos sueltos.' : 'Elige audios del dispositivo con el botón +.'}<br>
        ${NATIVE ? '<button class="btn accent" data-empty="scan">' + icon('scan') + 'Escanear música</button> ' : ''}<button class="btn" data-empty="add">${icon('plus')}Elegir archivos</button></li>`;
    rows.push(empty);
  }
  ul.innerHTML = rows.join('');
  ul.classList.toggle('paused', !isPlaying());
  const n = ids.length;
  $('count').textContent = !n ? '' : settings.libView === 'radios' && !pl ? `${n} ${n === 1 ? 'radio' : 'radios'}` : `${n} ${n === 1 ? 'pista' : 'pistas'} · ${fmt(total)}`;
}

function renderLists() {
  const ul = $('lists');
  if (!playlists.length) { ul.innerHTML = '<li class="empty" style="display:block"><b>Sin listas todavía</b>Crea una lista y agrega canciones desde la biblioteca o desde YouTube.</li>'; return; }
  ul.innerHTML = playlists.map(p => {
    const dur = p.trackIds.reduce((a, id) => a + (tracks.get(id)?.duration || 0), 0);
    return `<li data-pl="${esc(p.id)}"><span class="cover">${icon('playlist')}</span><div><div class="tt">${esc(p.name)}</div><div class="ar">${p.trackIds.length} pistas · ${fmt(dur)}</div></div><span></span><button class="m ibtn" data-plmenu aria-label="Opciones">${icon('more')}</button></li>`;
  }).join('');
}
function refreshLists() { if (view.tab === 'lists' && !view.plId) renderLists(); else if (view.tab !== 'yt' && view.tab !== 'radio' && view.tab !== 'vid') renderTracks(); }

async function addFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  const added = [];
  let i = 0;
  for (const f of files) {
    i++;
    toast(`Importando ${i} de ${files.length}: ${f.name}`, 8000);
    try {
      const id = 'loc:' + uid();
      const ext = extOf(f.name);
      const tags = await readTags(f, f.name);
      let duration = 0;
      if (!RARE_EXT.includes(ext)) { const u = URL.createObjectURL(f); duration = await probeDuration(u); URL.revokeObjectURL(u); }
      const t = { id, kind: 'local', name: f.name, ext, title: tags.title, artist: tags.artist, album: tags.album, duration, size: f.size,
        mime: f.type || MIME[ext] || 'application/octet-stream', sampleRate: tags.sampleRate || 0, addedAt: Date.now() + i, hasCover: !!tags.cover };
      await Blobs.put({ id, blob: f, cover: tags.cover || null });
      await Tracks.put(t);
      tracks.set(id, t); added.push(id);
    } catch (e) { console.warn(e); toast('No se pudo importar ' + f.name); }
  }
  if (added.length && ashellPending) { ashellPending = null; document.getElementById('ashellBanner')?.remove(); }
  const pl = curPlaylist();
  if (pl) { pl.trackIds.push(...added); await Playlists.put(pl); }
  else if (view.tab === 'lib') settings.libView = 'music';
  refreshLists();
  toast(`${added.length} ${added.length === 1 ? 'audio agregado' : 'audios agregados'}`);
  requestPersist();
}

async function scanDevice() {
  if (!Native) return;
  toast('Leyendo la música del teléfono…', 10000);
  try {
    const r = await Native.scan();
    const list = r.tracks || [];
    const seen = new Set(); const now = Date.now();
    const batch = list.map((x, i) => {
      const id = 'dev:' + x.id; seen.add(id);
      const prev = tracks.get(id);
      const t = { id, kind: 'device', uri: x.uri, name: x.name || '', ext: extOf(x.name), title: x.title || x.name,
        artist: x.artist && x.artist !== '<unknown>' ? x.artist : '', album: x.album || '', duration: (x.duration || 0) / 1000,
        size: x.size || 0, mime: x.mime || '', addedAt: prev?.addedAt || (x.dateAdded ? x.dateAdded * 1000 : now - i), hasCover: false, converted: prev?.converted };
      tracks.set(id, t); return t;
    });
    await Tracks.putMany(batch);
    for (const t of [...tracks.values()]) if (t.kind === 'device' && !seen.has(t.id)) { tracks.delete(t.id); await Tracks.del(t.id); }
    if (view.tab === 'lib') settings.libView = 'music';
    refreshLists();
    toast(`${batch.length} canciones encontradas en el teléfono`);
  } catch (e) { toast('No se pudo leer la música: ' + (e.message || e), 4500); }
}

function addToPlaylist(ids) {
  menu('Agregar a una lista', [
    ...playlists.map(p => ({ icon: 'playlist', label: `${p.name} (${p.trackIds.length})`, action: async () => { p.trackIds.push(...ids); await Playlists.put(p); refreshLists(); toast('Agregado a ' + p.name); } })),
    { icon: 'plus', label: 'Nueva lista…', action: async () => {
      const name = await askText('Nueva lista', 'Nombre de la lista', '', 'Crear');
      if (!name) return;
      const p = { id: 'pl:' + uid(), name, trackIds: [...ids], created: Date.now() };
      playlists.push(p); await Playlists.put(p); refreshLists(); toast(`Lista "${name}" creada`);
    } },
  ]);
}

function trackMenu(id) {
  const t = tracks.get(id); if (!t) return;
  if (t.kind === 'radio') {
    menu(t.title, [
      { icon: 'play', label: 'Escuchar', action: () => playFromView(id) },
      { icon: 'star', label: 'Quitar de favoritas', danger: true, action: () => { toggleFav(id); refreshLists(); } },
    ]);
    return;
  }
  const pl = curPlaylist();
  menu(t.title || 'Pista', [
    { icon: 'play', label: 'Reproducir', action: () => playFromView(id) },
    { icon: 'listadd', label: 'Agregar a una lista', action: () => addToPlaylist([id]) },
    t.kind === 'yt' ? { icon: 'download', label: 'Guardar para escuchar sin conexión', action: () => downloadYouTube({ id: t.ytId, title: t.title, author: t.artist, duration: t.duration, thumb: t.thumb }) } : null,
    pl ? { icon: 'close', label: 'Quitar de esta lista', action: async () => { const k = pl.trackIds.indexOf(id); if (k >= 0) pl.trackIds.splice(k, 1); await Playlists.put(pl); refreshLists(); } } : null,
    { icon: 'info', label: 'Información', action: () => showInfo(t) },
    t.kind !== 'yt' ? { icon: 'trash', label: 'Quitar de la biblioteca', danger: true, action: async () => {
      const ok = await confirmBox('Quitar de la biblioteca', t.kind === 'device'
        ? 'JcMUsiC deja de mostrarla. El archivo sigue en tu teléfono.'
        : 'Se borra la copia guardada en JcMUsiC. No se puede deshacer.', 'Quitar');
      if (!ok) return;
      await Tracks.del(id); await Blobs.del(id); await Blobs.del('conv:' + id);
      tracks.delete(id);
      for (const p of playlists) { const n = p.trackIds.length; p.trackIds = p.trackIds.filter(x => x !== id); if (p.trackIds.length !== n) await Playlists.put(p); }
      refreshLists();
    } } : null,
  ]);
}

function showInfo(t) {
  $('menuTitle').textContent = 'Información';
  const rows = [
    ['Título', t.title], ['Artista', t.artist], ['Álbum', t.album], ['Archivo', t.name],
    ['Origen', t.kind === 'yt' ? 'YouTube en línea' : t.kind === 'device' ? 'Teléfono' : t.ytId ? 'YouTube guardado' : 'Importado'],
    ['Formato', t.converted ? 'FLAC convertido desde ' + (t.ext || '?').toUpperCase() : (t.ext || t.mime || '').toUpperCase()],
    ['Duración', t.duration ? fmt(t.duration) : ''], ['Tamaño', t.size ? (t.size / 1048576).toFixed(2) + ' MB' : ''],
    ['Bitrate', t.size && t.duration ? Math.round(t.size * 8 / t.duration / 1000) + ' kbps' : ''],
  ].filter(r => r[1]);
  $('menuBody').innerHTML = `<pre class="log">${rows.map(r => `${r[0].padEnd(10)} ${esc(r[1])}`).join('\n')}</pre>`;
  openSheet($('sheetMenu'));
}

function listMenu(pl) {
  menu(pl.name, [
    { icon: 'play', label: 'Reproducir la lista', action: () => { view.plId = pl.id; setTab('lists'); if (viewIds.length) playFromView(viewIds[0]); } },
    { icon: 'edit', label: 'Cambiar nombre', action: async () => { const n = await askText('Cambiar nombre', 'Nombre', pl.name); if (!n) return; pl.name = n; await Playlists.put(pl); refreshLists(); } },
    { icon: 'sort', label: 'Invertir orden', action: async () => { pl.trackIds.reverse(); await Playlists.put(pl); refreshLists(); } },
    { icon: 'check', label: 'Quitar duplicados', action: async () => { pl.trackIds = [...new Set(pl.trackIds)]; await Playlists.put(pl); refreshLists(); } },
    { icon: 'trash', label: 'Eliminar la lista', danger: true, action: async () => {
      if (!(await confirmBox('Eliminar lista', `Se elimina "${pl.name}". Las canciones siguen en la biblioteca.`, 'Eliminar'))) return;
      await Playlists.del(pl.id); playlists = playlists.filter(p => p !== pl);
      if (view.plId === pl.id) view.plId = null;
      setTab('lists');
    } },
  ]);
}

function sortMenu() {
  const pl = curPlaylist();
  const opts = [['added', 'Agregadas recientemente'], ['title', 'Título'], ['artist', 'Artista'], ['duration', 'Duración']];
  menu('Ordenar por', opts.map(([k, label]) => ({
    icon: 'sort', label, sel: !pl && settings.libSort === k,
    action: async () => {
      if (pl) {
        const rank = new Map(libraryIds(k).map((id, i) => [id, i]));
        pl.trackIds.sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
        await Playlists.put(pl);
      } else { settings.libSort = k; saveSettings(); }
      renderTracks();
    },
  })));
}

/* ================= Reproducción ================= */
function buildOrder(startIdx) {
  const n = player.list.length;
  player.order = [...Array(n).keys()];
  if (player.shuffle) {
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [player.order[i], player.order[j]] = [player.order[j], player.order[i]]; }
    const k = player.order.indexOf(startIdx);
    if (k > 0) { player.order.splice(k, 1); player.order.unshift(startIdx); }
    player.pos = startIdx >= 0 ? 0 : -1;
  } else player.pos = startIdx;
}
function playFromView(id) {
  engine.init(); engine.resume();
  player.list = [...viewIds];
  buildOrder(player.list.indexOf(id));
  playTrack(id);
}

function loadSrc(url, timeout = 20000) {
  return new Promise((resolve, reject) => {
    const ok = () => { done(); resolve(); };
    const bad = () => { const err = audio.error; done(); reject(new Error(err ? `código ${err.code}` : 'error')); };
    const to = setTimeout(() => { done(); reject(new Error('sin respuesta')); }, timeout);
    function done() { clearTimeout(to); audio.removeEventListener('canplay', ok); audio.removeEventListener('loadedmetadata', ok); audio.removeEventListener('error', bad); }
    audio.addEventListener('canplay', ok);
    audio.addEventListener('loadedmetadata', ok);
    audio.addEventListener('error', bad);
    audio.src = url;
    audio.load();
  });
}
function setObjUrl(blob) {
  if (player.objUrl) URL.revokeObjectURL(player.objUrl);
  player.objUrl = URL.createObjectURL(blob);
  return player.objUrl;
}
async function blobFor(t) {
  if (t.kind === 'local') { const r = await Blobs.get(t.id); if (!r) throw new Error('el archivo ya no está en la biblioteca'); return r.blob; }
  if (t.kind === 'device') {
    const conv = await Blobs.get('conv:' + t.id);
    if (conv) return conv.blob;
    const res = await fetch(Cap.convertFileSrc(t.uri));
    if (!res.ok) throw new Error('no se pudo leer el archivo del teléfono');
    const b = await res.blob();
    return b.type ? b : new Blob([b], { type: t.mime || MIME[t.ext] || '' });
  }
  throw new Error('origen no soportado');
}
async function convertAndStore(t, blob) {
  const out = await transcode(blob, t.name || ('audio.' + (t.ext || 'bin')), msg => setMarquee(msg));
  if (t.kind === 'local') {
    const prev = await Blobs.get(t.id);
    await Blobs.put({ id: t.id, blob: out, cover: prev?.cover || null });
    t.converted = true; t.size = out.size; t.mime = 'audio/flac';
  } else { await Blobs.put({ id: 'conv:' + t.id, blob: out }); t.converted = true; }
  await Tracks.put(t);
  return out;
}

async function playTrack(id, { autoplay = true, startAt = 0 } = {}) {
  const t = tracks.get(id); if (!t) return;
  const token = ++player.token;
  player.cur = t; player.kbps = 0; player.loading = true; player.buffering = false; player.stopped = false;
  // Detiene con un fundido la canción anterior mientras carga la nueva: así su final no salta a otra pista
  await softPause();
  stopRaw();
  if (player.embed && !(t.kind === 'yt' && !NATIVE && !settings.ytServer)) stopEmbed();
  else if (player.embed) { try { ytp.pauseVideo(); } catch {} }
  if (token !== player.token) return;
  if (t.kind !== 'radio') destroyHls();
  updateDisplay(); renderIfTracks(); scrollToCurrent();
  setMarquee('Cargando…');
  try {
    if (t.kind === 'yt') await playYouTube(t, token);
    else if (t.kind === 'radio') await playRadio(t, token);
    else {
      let blob = await blobFor(t);
      if (token !== player.token) return;
      if (RARE_EXT.includes(t.ext) && !t.converted) blob = await convertAndStore(t, blob);
      if (token !== player.token) return;
      try { await loadSrc(setObjUrl(blob)); }
      catch (e) {
        if (t.converted) throw e;
        toast('Formato no nativo: convirtiendo con el decodificador universal…', 4000);
        blob = await convertAndStore(t, blob);
        if (token !== player.token) return;
        await loadSrc(setObjUrl(blob));
      }
      if (!t.duration && isFinite(audio.duration)) { t.duration = audio.duration; Tracks.put(t); }
      player.kbps = t.size && t.duration ? Math.round(t.size * 8 / t.duration / 1000) : 0;
    }
    if (token !== player.token) return;
    if (startAt && t.kind !== 'radio' && !player.embed) { try { audio.currentTime = startAt; } catch {} }
    player.loading = false;
    updateDisplay(); updateMediaSession(); saveSession();
    if (autoplay && !player.raw && !player.embed) await doPlay();
    prefetchNextYouTube();
  } catch (e) {
    if (token !== player.token) return;
    player.loading = false;
    console.warn(e);
    toast(e.message || String(e), 6000);
    setMarquee('No se pudo cargar: ' + (t.title || ''));
    updateDisplay();
  }
}

async function* ytCandidates(id) {
  const preferOpus = settings.ytFormat !== 'm4a';
  if (ytn) yield* ytn.candidates(id, preferOpus);
  yield* yt.candidates(id);
}

/* ---- YouTube: descarga completa antes de sonar (sin cortes por la red) ---- */
const ytCache = new Map();          // id de video -> { blob, kbps, meta }
const YT_CACHE_MAX = 4;
function cachePut(id, v) {
  ytCache.delete(id); ytCache.set(id, v);
  while (ytCache.size > YT_CACHE_MAX) ytCache.delete(ytCache.keys().next().value);
}
// Descarga con progreso y detección de bloqueo (si no llegan datos en 15 s, se prueba otra fuente)
async function fetchAudio(url, onProgress, outerSignal) {
  const ac = new AbortController();
  const abort = () => ac.abort();
  outerSignal?.addEventListener('abort', abort);
  let stallT = setTimeout(abort, 15000);
  try {
    const r = await fetch(url, { signal: ac.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const total = +r.headers.get('content-length') || 0;
    const reader = r.body.getReader();
    const chunks = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(stallT); stallT = setTimeout(abort, 15000);
      chunks.push(value); got += value.length;
      onProgress?.(got, total);
    }
    if (got < 20000) throw new Error('respuesta vacía');
    const ctype = (r.headers.get('content-type') || '').split(';')[0];
    return new Blob(chunks, { type: ctype.startsWith('audio/') ? ctype : 'audio/webm' });
  } finally { clearTimeout(stallT); outerSignal?.removeEventListener('abort', abort); }
}
async function getYouTubeAudio(ytId, onProgress, signal) {
  if (ytCache.has(ytId)) return ytCache.get(ytId);
  const tried = [];
  for await (const c of ytCandidates(ytId)) {
    if (signal?.aborted) throw new Error('cancelado');
    try {
      const blob = await fetchAudio(c.url, (g, tot) => onProgress?.(g, tot, c), signal);
      if (c.kind === 'native') ytn.markGood(c); else yt.markGood(c);
      const v = { blob, kbps: c.kbps || 0, meta: c.meta || null, source: c.kind === 'native' ? c.source : host(c.source) };
      cachePut(ytId, v);
      return v;
    } catch (e) { tried.push(`${c.kind === 'native' ? c.source : host(c.source)}: ${e.message || e}`); }
  }
  const err = new Error('sin fuente'); err.tried = tried; throw err;
}
function applyYtMeta(t, meta) {
  if (!meta) return;
  if (meta.title && (!t.title || t.title.startsWith('Video '))) t.title = meta.title;
  if (meta.author && (!t.artist || t.artist === 'Enlace pegado')) t.artist = meta.author;
  if (meta.duration && !t.duration) t.duration = meta.duration;
  if (tracks.has(t.id) && t.kind !== 'radio') Tracks.put(t);
}
async function playYouTube(t, token) {
  if (!NATIVE && !settings.ytServer) return playEmbed(t, token);
  if (!NATIVE) {
    try { return await playYouTubeStream(t, token); }
    catch (e) { if (token !== player.token) return; toast('Tu servidor no respondió: uso el reproductor oficial de YouTube.', 3500); return playEmbed(t, token); }
  }
  if (settings.ytPreload) {
    try {
      const v = await getYouTubeAudio(t.ytId, (g, tot) => {
        if (token === player.token) setMarquee(tot ? `Preparando ${Math.round(g / tot * 100)} %  ·  ${t.title}` : `Preparando ${(g / 1048576).toFixed(1)} MB`);
      });
      if (token !== player.token) return;
      await loadSrc(setObjUrl(v.blob), 15000);
      player.kbps = v.kbps; applyYtMeta(t, v.meta);
      ytMsg('Sonando desde ' + v.source + (v.kbps ? ` · ${v.kbps} kbps` : '') + ' · sin conexión durante la canción');
      if (!t.duration && isFinite(audio.duration)) t.duration = audio.duration;
      return;
    } catch (e) {
      if (token !== player.token) return;
      return failYouTube(e.tried || [e.message]);
    }
  }
  return playYouTubeStream(t, token);
}
async function playYouTubeStream(t, token) {
  const tried = [];
  for await (const c of ytCandidates(t.ytId)) {
    if (token !== player.token) return;
    const label = c.kind === 'native' ? c.source : host(c.source);
    setMarquee('Conectando con ' + label + '…');
    try {
      await loadSrc(c.url, c.kind === 'server' ? 30000 : 20000);
      if (c.kind === 'native') ytn.markGood(c); else yt.markGood(c);
      player.kbps = c.kbps || 0; applyYtMeta(t, c.meta);
      ytMsg('Sonando desde ' + label + (c.kbps ? ` · ${c.kbps} kbps` : ''));
      if (!t.duration && isFinite(audio.duration)) t.duration = audio.duration;
      return;
    } catch (e) { tried.push(`${label}: ${e.message || e}`); }
  }
  failYouTube(tried);
}
function failYouTube(tried) {
  const nativeErr = ytn ? ytn.lastErrors : [];
  const detail = [...nativeErr, ...tried].slice(0, 4).join(' · ');
  ytMsg(detail ? 'Falló: ' + detail : 'No hay fuentes de YouTube configuradas');
  throw new Error(NATIVE
    ? 'YouTube no entregó el audio. Toca Ajustes, Probar YouTube directo, para ver el motivo.'
    : 'Para YouTube en la versión web necesitas tu servidor yt-dlp (Ajustes, YouTube).');
}
// Mientras suena una canción, descarga en segundo plano la siguiente de YouTube: el cambio es inmediato
let prefetchAC = null;
function prefetchNextYouTube() {
  if (!settings.ytPreload) return;
  const p = nextIndex(1);
  if (p < 0) return;
  const nt = tracks.get(player.list[player.order[p]]);
  if (!nt || nt.kind !== 'yt' || ytCache.has(nt.ytId)) return;
  prefetchAC?.abort();
  prefetchAC = new AbortController();
  const sig = prefetchAC.signal;
  setTimeout(() => { if (!sig.aborted) getYouTubeAudio(nt.ytId, null, sig).catch(() => {}); }, 8000);
}

/* ---- Radio en vivo ---- */
let radioTries = 0, metaT = null;

/* HLS (radios por segmentos): hls.js se carga solo cuando hace falta */
let hls = null;
function destroyHls() { if (hls) { try { hls.destroy(); } catch {} hls = null; } }
function loadHlsLib() {
  if (window.Hls) return Promise.resolve(window.Hls);
  return new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/hls/hls.light.min.js';
    sc.onload = () => res(window.Hls);
    sc.onerror = () => rej(new Error('no se pudo cargar el decodificador HLS'));
    document.head.appendChild(sc);
  });
}
async function loadHls(url, via, timeout = 20000) {
  const Hls = await loadHlsLib();
  if (!Hls || !Hls.isSupported()) throw new Error('este equipo no soporta HLS');
  destroyHls();
  return new Promise((resolve, reject) => {
    const h = hls = new Hls({
      enableWorker: true, lowLatencyMode: false, liveSyncDurationCount: 3, maxBufferLength: 40,
      manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 4,
      xhrSetup: via ? (xhr, u) => { xhr.open('GET', via(u), true); } : undefined,
    });
    let settled = false;
    const to = setTimeout(() => fail(new Error('sin respuesta')), timeout);
    function cleanup() { clearTimeout(to); audio.removeEventListener('canplay', ok); }
    function ok() { if (settled) return; settled = true; cleanup(); resolve(); }
    function fail(e) { if (settled) return; settled = true; cleanup(); if (hls === h) destroyHls(); reject(e); }
    audio.addEventListener('canplay', ok);
    h.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (!settled) { fail(new Error('HLS ' + (d.details || d.type))); return; }
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) h.startLoad();
      else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
      else setTimeout(() => radioRecover('error'), 1000);
    });
    h.attachMedia(audio);
    h.loadSource(url);
  });
}

// Envuelve una URL en forma de ruta (/h/<esquema>/<host>/<ruta>) para que HLS resuelva sus segmentos
// relativos contra la ruta original de la emisora y no contra el proxy.
function pathWrapper(base) {
  const abs = new URL(base, location.href).href.replace(/\/+$/, '');
  const baseOrigin = new URL(abs).origin;
  let lastUp = '';
  return u => {
    if (u.startsWith(abs + '/h/')) return u;                 // ya envuelta (segmento relativo resuelto)
    if (u.startsWith(baseOrigin + '/') && lastUp) u = lastUp + u.slice(baseOrigin.length);   // ruta absoluta del sitio
    const x = new URL(u);
    lastUp = x.origin;
    return `${abs}/h/${x.protocol.replace(':', '')}/${x.host}${x.pathname}${x.search}`;
  };
}
// Caminos para llegar a una radio: en la APK el proxy nativo y luego directo; en la web directo (https) o tu servidor
function radioRoutes(url) {
  const enc = encodeURIComponent;
  const r = [];
  if (NATIVE) r.push({ label: 'app', wrap: u => '/_radio?u=' + enc(u), hlsWrap: () => pathWrapper('/_radio') });
  if (url.startsWith('https://')) r.push({ label: 'directo', wrap: null, hlsWrap: () => null });
  if (!NATIVE && settings.ytServer) r.push({ label: 'tu servidor', wrap: u => settings.ytServer + '/radio?u=' + enc(u), hlsWrap: () => pathWrapper(settings.ytServer + '/radio') });
  return r;
}
// Diagnóstico: pide los primeros bytes para saber qué respondió la fuente
async function probe(url) {
  try {
    const ac = new AbortController(); const tt = setTimeout(() => ac.abort(), 6000);
    const r = await fetch(url, { headers: { Range: 'bytes=0-2047' }, signal: ac.signal });
    clearTimeout(tt);
    const ct = (r.headers.get('content-type') || '').split(';')[0];
    let extra = '';
    if (ct.startsWith('text/')) { extra = (await r.text()).slice(0, 80).replace(/\s+/g, ' '); } else { try { await r.body?.cancel(); } catch {} }
    return `HTTP ${r.status} ${ct}${extra ? ' «' + extra + '»' : ''}`;
  } catch (e) { return e.name === 'AbortError' ? 'sin respuesta' : (e.message || 'bloqueado'); }
}
// Último recurso: reproductor simple sin ecualizador (acepta cualquier emisora que el teléfono pueda abrir)
const rawAudio = new Audio();
rawAudio.preload = 'none';
function rawActive() { return player.raw && !!rawAudio.src; }
function stopRaw() { if (rawAudio.src) { rawAudio.pause(); rawAudio.removeAttribute('src'); rawAudio.load(); } player.raw = false; $('flagDsp').title = ''; }
function rawPlay(url, timeout = 12000) {
  return new Promise((resolve, reject) => {
    const ok = () => { done(); resolve(); };
    const bad = () => { done(); reject(new Error('código ' + (rawAudio.error?.code || '?'))); };
    const to = setTimeout(() => { done(); reject(new Error('sin respuesta')); }, timeout);
    function done() { clearTimeout(to); rawAudio.removeEventListener('playing', ok); rawAudio.removeEventListener('error', bad); }
    rawAudio.addEventListener('playing', ok); rawAudio.addEventListener('error', bad);
    rawAudio.volume = Math.pow(engine.s.volume, 2);
    rawAudio.src = url;
    rawAudio.play().catch(() => {});
  });
}
['play', 'pause', 'playing'].forEach(ev => rawAudio.addEventListener(ev, () => { if (player.raw) { updateDisplay(); nativeService(!rawAudio.paused); } }));

async function playRadio(t, token) {
  let srcs = radioSources(t);
  const good = (settings.radioGood || {})[t.uuid];
  if (good) srcs = [...srcs.filter(s => s.url === good.url && s.type === good.type), ...srcs.filter(s => !(s.url === good.url && s.type === good.type))];
  const plan = [];
  for (const s of srcs) for (const r of radioRoutes(s.url)) plan.push({ s, r });
  const tried = [];
  for (let i = 0; i < plan.length; i++) {
    const { s, r } = plan[i];
    if (token !== player.token) return;
    setMarquee(`Sintonizando ${t.title} (${i + 1} de ${plan.length + 1})…`);
    const target = s.type === 'hls' ? null : (r.wrap ? r.wrap(s.url) : s.url);
    try {
      if (s.type === 'hls') { const w = r.hlsWrap(); await loadHls(w ? w(s.url) : s.url, w, 15000); }
      else { destroyHls(); await loadSrc(target, 10000); }
      if (token !== player.token) return;
      return radioOk(t, s);
    } catch (e) {
      destroyHls();
      let why = e.message || String(e);
      if (target) why += ' · ' + await probe(target);
      tried.push(`${host(s.url)} ${s.type === 'hls' ? 'HLS' : 'audio'} (${r.label}): ${why}`);
    }
  }
  // Último recurso sin ecualizador: el teléfono abre la emisora por su cuenta
  for (const s of srcs.filter(x => x.type === 'stream' && (NATIVE || x.url.startsWith('https://')))) {
    if (token !== player.token) return;
    setMarquee(`Sintonizando ${t.title} (modo simple)…`);
    try {
      audio.pause(); audio.removeAttribute('src');
      player.raw = true;
      await rawPlay(s.url);
      if (token !== player.token) { stopRaw(); return; }
      toast('Esta emisora suena sin ecualizador ni efectos (modo simple).', 4000);
      return radioOk(t, s);
    } catch (e) { stopRaw(); tried.push(`${host(s.url)} simple: ${e.message || e}`); }
  }
  console.warn('radio', t.title, tried);
  $('radioStatus').textContent = 'Detalle: ' + tried.slice(0, 3).join(' | ');
  if (settings.radioGood?.[t.uuid]) { delete settings.radioGood[t.uuid]; saveSettings(); }
  throw new Error(`${t.title} no responde en este momento. Abajo de la lista de radios ves el detalle del error.`);
}
function radioOk(t, s) {
  player.kbps = t.bitrate || 0;
  radioTries = 0;
  settings.radioGood = { ...(settings.radioGood || {}), [t.uuid]: { url: s.url, type: s.type } };
  saveSettings();
  radios.click(t.uuid);
  startRadioMeta(t);
}
function startRadioMeta(t) {
  clearInterval(metaT);
  t.now = '';
  if (!Native) return;
  const poll = async () => {
    if (player.cur !== t) { clearInterval(metaT); return; }
    try {
      const r = await Cap.nativePromise('RetroNative', 'radioMeta', {});
      const now = (r && r.title) || '';
      if (now !== t.now) { t.now = now; updateDisplay(); updateMediaSession(); }
    } catch {}
  };
  setTimeout(poll, 2500);
  metaT = setInterval(poll, 8000);
}
// Si la radio se corta (red móvil), se reconecta sola hasta 4 veces
let stallT = null;
function radioRecover(reason) {
  const t = player.cur;
  if (!t || t.kind !== 'radio' || player.loading || player.stopped || (audio.paused && reason !== 'error')) return;
  if (radioTries >= 4) { toast('La radio se cortó. Toca reproducir para volver a intentar.', 5000); return; }
  radioTries++;
  setMarquee(`Reconectando ${t.title} (${radioTries})…`);
  playTrack(t.id);
}
audio.addEventListener('waiting', () => {
  player.buffering = true; updateDisplay();
  clearTimeout(stallT);
  if (player.cur?.kind === 'radio') stallT = setTimeout(() => radioRecover('stall'), 9000);
});
audio.addEventListener('playing', () => { player.buffering = false; clearTimeout(stallT); updateDisplay(); });
audio.addEventListener('error', () => { if (player.cur?.kind === 'radio' && !player.loading) setTimeout(() => radioRecover('error'), 1500); });


/* ---- YouTube oficial incrustado (versión web sin servidor, por ejemplo iPhone) ----
   YouTube no deja procesar el audio de su reproductor: suena sin ecualizador. */
let ytp = null, ytApi = null, embedTick = null;
function loadYtApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApi) return ytApi;
  ytApi = new Promise((res, rej) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev && prev(); res(); };
    const sc = document.createElement('script');
    sc.src = 'https://www.youtube.com/iframe_api';
    sc.onerror = () => { ytApi = null; rej(new Error('no se pudo cargar el reproductor de YouTube')); };
    document.head.appendChild(sc);
    setTimeout(() => rej(new Error('YouTube no respondió')), 15000);
  });
  return ytApi;
}
function embedState() { try { return ytp && ytp.getPlayerState ? ytp.getPlayerState() : -1; } catch { return -1; } }
function stopEmbed() {
  clearInterval(embedTick);
  if (ytp) { try { ytp.stopVideo(); } catch {} }
  player.embed = false;
  $('ytEmbedWrap').hidden = true;
  document.documentElement.classList.remove('embed-mode');
}
function onEmbedState(e) {
  const S = window.YT.PlayerState;
  player.buffering = e.data === S.BUFFERING;
  if (e.data === S.PLAYING) {
    player.loading = false; nativeService(true);
    // Enlaces pegados: toma el título real del video
    const t = player.cur;
    try { const d = ytp.getVideoData(); if (t && d && d.title && (t.title || '').startsWith('Video ')) { t.title = d.title; if (d.author) t.artist = d.author; } } catch {}
  }
  if (e.data === S.ENDED) {
    if (player.repeat === 2) { ytp.seekTo(0, true); ytp.playVideo(); return; }
    go(1); return;
  }
  updateDisplay();
}
async function playEmbed(t, token) {
  await softPause();
  setMarquee('Abriendo YouTube…');
  await loadYtApi();
  if (token !== player.token) return;
  player.embed = true;
  $('ytEmbedWrap').hidden = false;
  document.documentElement.classList.add('embed-mode');
  if (!ytp) {
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('YouTube no respondió')), 15000);
      ytp = new window.YT.Player('ytEmbed', {
        videoId: t.ytId,
        playerVars: { playsinline: 1, autoplay: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: () => { clearTimeout(to); res(); },
          onStateChange: onEmbedState,
          onError: ev => {
            const why = { 2: 'enlace inválido', 5: 'error del reproductor', 100: 'el video ya no existe', 101: 'el autor no permite verlo fuera de YouTube', 150: 'el autor no permite verlo fuera de YouTube' }[ev.data] || 'error ' + ev.data;
            toast('YouTube: ' + why + '. Paso a la siguiente.', 4000);
            setTimeout(() => go(1), 1500);
          },
        },
      });
    });
  } else ytp.loadVideoById(t.ytId);
  try { ytp.setVolume(Math.round(engine.s.volume * 100)); ytp.playVideo(); } catch {}
  clearInterval(embedTick);
  embedTick = setInterval(() => { if (player.embed) updateTime(); }, 500);
  player.kbps = 0;
  ytMsg('Reproductor oficial de YouTube: suena sin ecualizador. Para el modo completo usa la APK o tu servidor yt-dlp.');
  // Si el navegador bloquea el inicio automático, avisa
  setTimeout(() => { if (player.embed && embedState() !== 1 && token === player.token) setMarquee('Toca el video para empezar'); }, 3000);
}
function isPlaying() {
  if (player.embed) return embedState() === 1;
  if (rawActive()) return !rawAudio.paused;
  return !audio.paused && !audio.ended;
}
function curTime() { if (player.embed) { try { return ytp.getCurrentTime() || 0; } catch { return 0; } } return audio.currentTime || 0; }
function curDur() { if (player.embed) { try { return ytp.getDuration() || NaN; } catch { return NaN; } } return audio.duration; }

/* ---- Reproducir y pausar con fundido corto (sin clics) ---- */
async function doPlay() {
  if (player.embed) { try { ytp.playVideo(); } catch {} return; }
  engine.init(); await engine.resume();
  if (engine.ready) { engine.fader.gain.cancelScheduledValues(engine.ctx.currentTime); engine.fader.gain.setValueAtTime(0, engine.ctx.currentTime); }
  try { await audio.play(); engine.fadeTo(1, 60); }
  catch { engine.fadeTo(1, 0); toast('Toca reproducir para empezar'); }
}
async function softPause() {
  if (player.embed && embedState() === 1) { try { ytp.pauseVideo(); } catch {} }
  if (rawActive() && !rawAudio.paused) rawAudio.pause();
  if (audio.paused) return;
  if (engine.ready && engine.ctx.state === 'running') { engine.fadeTo(0, 50); await new Promise(r => setTimeout(r, 60)); }
  audio.pause();
}
function nextIndex(dir) {
  const n = player.order.length;
  if (!n) return -1;
  let p = player.pos + dir;
  if (p >= n) { if (player.repeat === 1 || player.cur?.kind === 'radio') { if (player.shuffle) buildOrder(-1); p = 0; } else return -1; }
  if (p < 0) p = (player.repeat === 1 || player.cur?.kind === 'radio') ? n - 1 : 0;
  return p;
}
function go(dir) {
  if (!player.list.length) { if (viewIds.length) playFromView(viewIds[0]); return; }
  if (dir < 0 && player.cur?.kind !== 'radio' && curTime() > 4) { if (player.embed) ytp.seekTo(0, true); else audio.currentTime = 0; return; }
  const p = nextIndex(dir);
  if (p < 0) { stop(); return; }
  player.pos = p;
  playTrack(player.list[player.order[p]]);
}
async function stop() {
  player.stopped = true;
  if (player.embed) { try { ytp.pauseVideo(); ytp.seekTo(0, true); } catch {} updateDisplay(); return; }
  await softPause();
  if (player.cur?.kind === 'radio') { destroyHls(); stopRaw(); audio.removeAttribute('src'); audio.load(); clearInterval(metaT); }
  else { try { audio.currentTime = 0; } catch {} }
  updateDisplay();
}
function togglePlay() {
  if (player.embed) { try { embedState() === 1 ? ytp.pauseVideo() : ytp.playVideo(); } catch {} return; }
  engine.init(); engine.resume();
  if (player.cur?.kind === 'radio') {
    // En vivo: pausar corta la transmisión; al reanudar se vuelve a sintonizar al momento actual
    if (!audio.paused || rawActive()) { stop(); return; }
    playTrack(player.cur.id); return;
  }
  if (player.cur && audio.src) { if (audio.paused) doPlay(); else softPause(); }
  else if (viewIds.length) playFromView(viewIds[0]);
  else toast('Agrega audios o busca en YouTube');
}

audio.addEventListener('ended', () => {
  if (player.loading || player.cur?.kind === 'radio') return;
  if (player.repeat === 2) { audio.currentTime = 0; doPlay(); return; }
  const p = nextIndex(1);
  if (p < 0) { updateDisplay(); nativeService(false); return; }
  player.pos = p;
  playTrack(player.list[player.order[p]]);
});
audio.addEventListener('play', () => { updateDisplay(); nativeService(true); startViz(); $('tracks').classList.remove('paused'); });
audio.addEventListener('pause', () => { updateDisplay(); if (!player.loading) nativeService(false); $('tracks').classList.add('paused'); });
audio.addEventListener('timeupdate', () => { updateTime(); saveSessionSoon(); });
audio.addEventListener('durationchange', () => updateTime(true));

let svcStopT = null;
function nativeService(on) {
  if (!Native) return;
  clearTimeout(svcStopT);
  if (!on) { svcStopT = setTimeout(() => { if (audio.paused && !player.loading) callService(false); }, 60000); return; }
  callService(true);
}
function callService(on) {
  try {
    const p = on ? Native.startService({ title: player.cur ? ((player.cur.artist ? player.cur.artist + ' · ' : '') + player.cur.title) : 'JcMUsiC' }) : Native.stopService();
    p && p.catch && p.catch(() => {});
  } catch {}
}

/* ================= Display ================= */
let marqueeText = '';
function setMarquee(txt) {
  if (txt === marqueeText) return;
  marqueeText = txt;
  const box = document.querySelector('.vfd-title');
  const m = $('marquee');
  m.textContent = txt;
  box.classList.remove('scroll');
  requestAnimationFrame(() => {
    if (m.scrollWidth > box.clientWidth - 20) {
      m.textContent = txt + '     ·     ' + txt;
      box.style.setProperty('--marq', Math.max(10, txt.length * 0.32) + 's');
      box.classList.add('scroll');
    }
  });
}
function updateDisplay() {
  const t = player.cur;
  const playing = isPlaying();
  const live = t?.kind === 'radio';
  $('vfdState').innerHTML = player.loading || player.buffering ? '<span class="spin"></span>' : icon(playing ? (live ? 'live' : 'play') : 'pause');
  $('vfdState').style.opacity = t ? 1 : 0;
  $('btnPlay').querySelector('.ic-play').innerHTML = icon(playing ? 'pause' : 'play');
  $('btnPlay').setAttribute('aria-label', playing ? 'Pausar' : 'Reproducir');
  if (t && !player.loading) setMarquee(live ? `${t.title} · ${t.now || 'En vivo'}` : `${t.artist ? t.artist + ' · ' : ''}${t.title || t.name}`);
  $('seekWrap').classList.toggle('live', live);
  $('vfdKbps').textContent = player.kbps ? `${player.kbps} kbps` : '--- kbps';
  const khz = t?.sampleRate || engine.sampleRate || 0;
  $('vfdKhz').textContent = khz ? `${(khz / 1000).toFixed(khz % 1000 ? 1 : 0)} kHz` : '-- kHz';
  $('flagSrc').textContent = !t ? 'Local' : live ? 'Radio' : t.kind === 'yt' ? 'YouTube' : t.kind === 'device' ? 'Teléfono' : t.ytId ? 'YouTube' : 'Local';
  $('flagSrc').classList.toggle('on', !!t);
  if (rawActive() || player.embed) { $('flagDsp').textContent = 'Sin EQ'; $('flagDsp').classList.add('on'); } else if ($('flagDsp').textContent !== 'DSP') $('flagDsp').textContent = 'DSP';
  $('flagStereo').classList.toggle('on', !!t);
  $('btnShuffle').setAttribute('aria-pressed', String(player.shuffle));
  $('btnRepeat').setAttribute('aria-pressed', String(player.repeat > 0));
  $('btnRepeat').querySelector('.ic-rep').innerHTML = icon(player.repeat === 2 ? 'repeat1' : 'repeat');
  $('btnRepeat').setAttribute('aria-label', ['Repetir: no', 'Repetir: todo', 'Repetir: una'][player.repeat]);
  updateTime(true);
}

let lastTimeText = '';
let seekSlider;
function updateTime(force = false) {
  const d = curDur(), c = curTime();
  const dragging = seekSlider && seekSlider.el.classList.contains('dragging');
  const shown = dragging && isFinite(d) ? seekSlider.value / 1000 * d : c;
  const live = player.cur?.kind === 'radio';
  const remain = settings.remain && isFinite(d) && !live;
  const v = Math.max(0, Math.floor(remain ? d - shown : shown));
  const mm = Math.min(99, Math.floor(v / 60)), ss = v % 60;
  const txt = (remain ? '-' : '') + String(mm).padStart(2, '0') + ':' + String(ss).padStart(2, '0');
  if (force || txt !== lastTimeText) {
    lastTimeText = txt;
    drawSevenSeg($('vfdTime'), txt, { on: cssVar('--vfd'), off: cssVar('--vfd-dim'), glow: cssVar('--vfd-glow'), blur: parseFloat(cssVar('--glow')) || 0 });
  }
  $('tCur').textContent = fmt(shown);
  $('tDur').textContent = live ? 'En vivo' : isFinite(d) ? fmt(d) : (player.cur?.duration ? fmt(player.cur.duration) : '0:00');
  if (seekSlider && !dragging) seekSlider.set(!live && isFinite(d) && d > 0 ? c / d * 1000 : 0);
  if (!live && 'mediaSession' in navigator && navigator.mediaSession.setPositionState && isFinite(d) && d > 0) {
    try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: audio.playbackRate }); } catch {}
  }
}
// Marca la pista actual sin redibujar la lista (no se pierden toques durante el cambio de canción)
function renderIfTracks() {
  if (!$('paneRadio').hidden) { renderRadios(); return; }
  if ($('paneTracks').hidden) return;
  const ul = $('tracks');
  const curId = player.cur?.id;
  let found = false;
  ul.querySelectorAll('li.trk').forEach((li, i) => {
    const isCur = li.dataset.id === curId;
    if (isCur) found = true;
    if (li.classList.contains('cur') === isCur) return;
    li.classList.toggle('cur', isCur);
    const n = li.querySelector('.n');
    n.innerHTML = isCur ? '<span class="eqmini"><i></i><i></i><i></i></span>' : String(viewIds.indexOf(li.dataset.id) + 1);
  });
  if (!found && curId && viewIds.includes(curId)) renderTracks();
}
function scrollToCurrent() { const li = $('tracks').querySelector('li.cur'); if (li) li.scrollIntoView({ block: 'nearest' }); }

async function updateMediaSession() {
  if (!('mediaSession' in navigator)) return;
  const t = player.cur; if (!t) return;
  let art = [];
  if (player.coverUrl) { URL.revokeObjectURL(player.coverUrl); player.coverUrl = null; }
  try {
    if (t.kind === 'radio' && t.favicon) art = [{ src: t.favicon, sizes: '256x256' }];
    else if (t.thumb) art = [{ src: t.thumb, sizes: '320x180', type: 'image/jpeg' }];
    else if (t.hasCover) { const r = await Blobs.get(t.id); if (r?.cover) { player.coverUrl = URL.createObjectURL(r.cover); art = [{ src: player.coverUrl, sizes: '512x512', type: r.cover.type }]; } }
  } catch {}
  if (!art.length) art = [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }];
  navigator.mediaSession.metadata = t.kind === 'radio'
    ? new MediaMetadata({ title: t.now || t.title, artist: t.now ? t.title : 'En vivo', album: 'Radio', artwork: art })
    : new MediaMetadata({ title: t.title || t.name || 'JcMUsiC', artist: t.artist || '', album: t.album || 'JcMUsiC', artwork: art });
}
if ('mediaSession' in navigator) {
  const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
  h('play', () => (player.cur?.kind === 'radio' && !audio.src ? togglePlay() : doPlay())); h('pause', () => (player.cur?.kind === 'radio' ? stop() : softPause())); h('stop', () => stop());
  h('previoustrack', () => go(-1)); h('nexttrack', () => go(1));
  h('seekbackward', d => { audio.currentTime = Math.max(0, audio.currentTime - (d.seekOffset || 10)); });
  h('seekforward', d => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (d.seekOffset || 10)); });
  h('seekto', d => { audio.currentTime = d.seekTime; });
}

/* ================= Visualizador ================= */
const viz = $('viz');
let vizColors = null, vizRunning = false, peaks = new Float32Array(32), levels = new Float32Array(32), lastMeter = 0, clipHold = 0, freqBuf = null, timeBuf = null;
function startViz() { if (!vizRunning) { vizRunning = true; requestAnimationFrame(drawViz); } }
let lastVizT = 0;
function drawViz(ts, once = false) {
  // 30 cuadros por segundo y resolución máxima 2x: deja la CPU libre para el audio
  if (!once && ts - lastVizT < 32) { if (!audio.paused || levels.some(v => v > 1)) requestAnimationFrame(drawViz); else vizRunning = false; return; }
  lastVizT = ts;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const W = Math.round(viz.clientWidth * dpr), H = Math.round(viz.clientHeight * dpr);
  if (!W) { vizRunning = false; return; }
  if (viz.width !== W || viz.height !== H) { viz.width = W; viz.height = H; vizColors = null; }
  const g = viz.getContext('2d');
  if (!vizColors) {
    const grad = g.createLinearGradient(0, H, 0, 0);
    grad.addColorStop(0, cssVar('--vfd')); grad.addColorStop(1, cssVar('--viz-hi'));
    vizColors = { grad, dim: cssVar('--vfd-dim'), vfd: cssVar('--vfd') };
  }
  g.clearRect(0, 0, W, H);
  const a = engine.analyser;
  const active = a && !audio.paused && !document.hidden;
  const nb = 32, gap = Math.max(2, Math.round(W / nb * 0.28)), bw = (W - gap * (nb - 1)) / nb;
  if (settings.vizMode === 0) {
    if (a) { if (!freqBuf) freqBuf = new Uint8Array(a.frequencyBinCount); if (active) a.getByteFrequencyData(freqBuf); else freqBuf.fill(0); }
    const hz = engine.sampleRate && a ? engine.sampleRate / a.fftSize : 1;
    g.fillStyle = vizColors.dim;
    for (let i = 0; i < nb; i++) g.fillRect(i * (bw + gap), H - 2 * dpr, bw, 2 * dpr);
    g.fillStyle = vizColors.grad;
    for (let i = 0; i < nb; i++) {
      let v = 0;
      if (a) {
        const f0 = 35 * Math.pow(16000 / 35, i / nb), f1 = 35 * Math.pow(16000 / 35, (i + 1) / nb);
        const b0 = Math.max(1, Math.floor(f0 / hz)), b1 = Math.max(b0 + 1, Math.ceil(f1 / hz));
        for (let k = b0; k < b1 && k < freqBuf.length; k++) v = Math.max(v, freqBuf[k]);
      }
      const target = (v / 255) * H;
      levels[i] = target > levels[i] ? target : levels[i] * 0.84;
      if (levels[i] > 1) g.fillRect(i * (bw + gap), H - levels[i], bw, levels[i]);
    }
    g.fillStyle = vizColors.vfd;
    for (let i = 0; i < nb; i++) {
      peaks[i] = Math.max(peaks[i] - 1.6 * dpr, levels[i]);
      if (peaks[i] > 3 * dpr) g.fillRect(i * (bw + gap), H - peaks[i] - 3 * dpr, bw, 1.5 * dpr);
    }
  } else if (settings.vizMode === 1) {
    if (a) { if (!timeBuf) timeBuf = new Uint8Array(a.fftSize); if (active) a.getByteTimeDomainData(timeBuf); else timeBuf.fill(128); }
    g.strokeStyle = vizColors.vfd; g.lineWidth = 2 * dpr;
    g.beginPath();
    for (let x = 0; x < W; x += 3) {
      const v = timeBuf ? timeBuf[Math.floor(x / W * timeBuf.length)] / 255 : .5;
      const y = H / 2 + (v - .5) * H * 1.6;
      x ? g.lineTo(x, y) : g.moveTo(x, y);
    }
    g.stroke();
  } else { levels.fill(0); peaks.fill(0); }
  if (engine.ready && ts - lastMeter > 120) {
    lastMeter = ts;
    const m = engine.meters();
    if (m.clip) clipHold = ts + 700;
    $('flagClip').classList.toggle('on', ts < clipHold && !audio.paused);
    $('flagLim').classList.toggle('on', m.gr < -0.5 && !audio.paused);
  }
  if (once) return;
  const decaying = levels.some(v => v > 1) || peaks.some(p => p > 1);
  if (!audio.paused || decaying) requestAnimationFrame(drawViz);
  else { vizRunning = false; $('flagClip').classList.remove('on'); $('flagLim').classList.remove('on'); }
}

/* ================= Radio ================= */
let radioList = [], radioSearch = null, radioLoading = false;
async function loadRadios(force = false) {
  if (radioLoading) return;
  if (!force && radioList.length) { renderRadios(); return; }
  const cached = await kvGet('radiosPE2', null);
  if (!force && cached && Date.now() - cached.at < 24 * 3600e3 && cached.list?.length) { radioList = cached.list; renderRadios(); return; }
  radioLoading = true;
  $('radioStatus').textContent = 'Cargando radios del Perú…';
  try {
    radioList = await radios.peru();
    kvSet('radiosPE2', { at: Date.now(), list: radioList });
    // Las favoritas guardadas toman los enlaces actualizados
    let changed = false;
    settings.radioFavs = settings.radioFavs.map(f => { const n = radioList.find(x => x.uuid === f.uuid); if (n && (n.url !== f.url || n.md !== f.md)) { changed = true; return { ...f, url: n.url, md: n.md, alt: n.alt }; } return f; });
    if (changed) saveSettings();
  } catch (e) {
    if (cached?.list?.length) radioList = cached.list;
    $('radioStatus').textContent = 'Sin conexión con el directorio de radios. ' + (radioList.length ? 'Muestro la última lista guardada.' : 'Revisa tu internet y toca actualizar.');
  }
  radioLoading = false;
  renderRadios();
}
const isFav = uuid => settings.radioFavs.some(f => f.uuid === uuid);
function stationsShown() {
  if (radioSearch) return radioSearch;
  const base = settings.radioFilter === 'fav' ? settings.radioFavs : radioList;
  const q = $('radioQuery').value.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!q) return base;
  return base.filter(s => `${s.title} ${s.artist}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q));
}
function renderRadios() {
  const list = stationsShown();
  list.forEach(st => { if (!tracks.has(st.id)) tracks.set(st.id, st); });
  document.querySelectorAll('[data-rfilter]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.rfilter === settings.radioFilter && !radioSearch)));
  const curId = player.cur?.id;
  $('radios').innerHTML = list.length ? list.map(st => `
    <li class="rad${st.id === curId ? ' cur' : ''}" data-rid="${esc(st.id)}">
      <span class="logo">${st.favicon ? `<img src="${esc(st.favicon)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}${icon('radio')}</span>
      <div class="meta"><div class="tt">${esc(st.title)}</div><div class="ar">${esc(st.id === curId && st.now ? st.now : (st.artist || 'Perú'))}</div></div>
      <span class="d">${st.bitrate ? st.bitrate + ' kbps' : ''}</span>
      <button class="m${isFav(st.uuid) ? ' fav' : ''}" data-fav aria-label="${isFav(st.uuid) ? 'Quitar de favoritas' : 'Agregar a favoritas'}">${icon(isFav(st.uuid) ? 'staron' : 'star')}</button>
    </li>`).join('')
    : `<li class="empty"><b>${settings.radioFilter === 'fav' && !radioSearch ? 'Sin radios favoritas' : 'Sin resultados'}</b>${settings.radioFilter === 'fav' && !radioSearch ? 'Toca la estrella de una radio para tenerla siempre a mano.' : 'Prueba con otro nombre o toca buscar para ampliar la búsqueda fuera del Perú.'}</li>`;
  if (!radioLoading && !$('radioStatus').textContent.startsWith('Sin conexión')) {
    $('radioStatus').textContent = radioSearch ? `${list.length} radios encontradas` : settings.radioFilter === 'fav' ? `${list.length} favoritas` : `${list.length} radios del Perú`;
  }
}
function playStation(id) {
  engine.init(); engine.resume();
  const ids = stationsShown().map(s => s.id);
  player.list = ids;
  buildOrder(ids.indexOf(id));
  playTrack(id);
}
function toggleFav(id) {
  const st = tracks.get(id); if (!st) return;
  if (isFav(st.uuid)) settings.radioFavs = settings.radioFavs.filter(f => f.uuid !== st.uuid);
  else settings.radioFavs.push({ id: st.id, uuid: st.uuid, kind: 'radio', title: st.title, artist: st.artist, url: st.url, md: st.md || null, alt: st.alt || [], favicon: st.favicon, codec: st.codec, bitrate: st.bitrate });
  saveSettings();
  if (!$('paneRadio').hidden) renderRadios(); else refreshLists();
  toast(isFav(st.uuid) ? 'Agregada a favoritas' : 'Quitada de favoritas', 1500);
}

/* ================= YouTube ================= */
let ytItems = [];
function ytMsg(t) { $('ytStatus').textContent = t; $('ytHomeStatus').textContent = t; }
function showYtSearch(on) {
  $('ytSearchView').hidden = !on;
  $('ytHome').hidden = on;
  if (!on) { $('ytQuery').value = ''; renderHome(); if (!home.feed) loadHome(); }
}
async function ytSearch(q) {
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
function ytPlay(x) {
  engine.init(); engine.resume();
  const t = ytTrack(x);
  tracks.set(t.id, t);
  player.list = [t.id]; buildOrder(0);
  playTrack(t.id);
}
async function ytAddToList(x) { const t = ytTrack(x); tracks.set(t.id, t); await Tracks.put(t); addToPlaylist([t.id]); }
/* ================= iPhone / iPad: descargas con a-Shell ================= */
// La PWA copia "LINK CALIDAD" al portapapeles y abre el atajo YT_DOWNLOADER;
// ytdl.py (a-Shell) lo lee de ahí y guarda el archivo en Archivos → a-Shell → YT_DOWNLOADER.
const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let ashellPending = null;
function ashellDownload(x, kind) {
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

async function downloadYouTube(x) {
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
      refreshLists();
      toast('Guardado en Biblioteca, YouTube: ' + title, 3500);
      requestPersist();
      return;
    } catch (e) { console.warn('descarga', c.source, e); }
  }
  toast('No se pudo descargar. Revisa Ajustes, YouTube.', 4500);
}

/* ---- Inicio de YouTube ---- */
let home;
async function searchItems(q) {
  if (ytn) { try { const r = await ytn.search(q); if (r.length) return r; } catch {} }
  const r = await yt.search(q);
  return r.items || [];
}
function renderHome() {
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
  renderHome();
  try { await p; $('ytHomeStatus').textContent = ''; }
  catch (e) { $('ytHomeStatus').textContent = 'No se pudieron cargar las recomendaciones: ' + (e.message || e); }
  renderHome();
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
    fromHome ? { icon: 'close', label: 'No me interesa', action: () => { home.hide(x); renderHome(); toast('No verás más ese video', 1600); } } : null,
    { icon: 'film', label: 'Ver video sin anuncios', action: () => vp.openYouTube(x) },
    { icon: 'download', label: NATIVE ? `Descargar video (hasta ${settings.vQuality}p)` : IS_IOS ? `Descargar video con a-Shell (${Math.min(1080, settings.vQuality)}p)` : 'Descargar video (solo en la APK)',
      action: () => (!NATIVE && IS_IOS ? ashellDownload(x, 'video') : vlib.download(x)) },
    { icon: 'note', label: !NATIVE && IS_IOS && !settings.ytServer ? 'Descargar MP3 con a-Shell (sin anuncios y con EQ)' : 'Guardar solo el audio sin conexión', action: () => downloadYouTube(x) },
    { icon: 'listadd', label: 'Agregar a una lista', action: () => ytAddToList(x) },
  ]);
}

/* ================= Videos ================= */
let vp, vlib, vidRenderT = 0;
function renderVideos(fromProgress) {
  if (view.tab !== 'vid' || !vlib) return;
  // El progreso llega varias veces por segundo: se redibuja como máximo cada 700 ms
  const now = Date.now();
  if (fromProgress && now - vidRenderT < 700) return;
  vidRenderT = now;
  vlib.render($('vidList'), $('vidStatus'));
}
let voiceInfo = null;
async function ensureVoice() {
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
async function fillVoices() {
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

/* ================= Ajustes ================= */
async function openSettings() {
  fillVoices();
  $('sHaptics').checked = settings.haptics; $('sResume').checked = settings.resume;
  $('sQuality').value = String(settings.vQuality); $('sSubs').value = settings.vSubs; $('sDubAuto').checked = settings.dubAuto;
  $('sDubYt').checked = settings.dubYtTrack; $('sDubRate').value = String(settings.dubRate); $('sDubOrig').value = String(settings.dubOrig);
  $('sServer').value = settings.ytServer; $('sFormat').value = settings.ytFormat;
  $('sPiped').value = settings.pipedList.join('\n'); $('sInv').value = settings.invList.join('\n');
  $('sUsePublic').checked = settings.usePublic; $('sClientsUrl').value = settings.clientsUrl; $('sYtPreload').checked = settings.ytPreload;
  $('ytModeHint').textContent = NATIVE
    ? 'La app pide el audio directo a YouTube desde tu teléfono. Si YouTube cambia algo, toca Actualizar clientes o usa tu servidor yt-dlp como respaldo.'
    : 'En la versión web el navegador no puede hablar directo con YouTube. Usa tu servidor yt-dlp en Termux (http://127.0.0.1:8765) o instala la APK.';
  $('sDecoderState').textContent = isLoaded() ? 'Listo' : (await isCached()) ? 'Descargado' : '';
  const st = await storageInfo();
  $('sStorage').textContent = `Usas ${(st.usage / 1048576).toFixed(1)} MB de ${(st.quota / 1073741824).toFixed(1)} GB disponibles. ${st.persisted ? 'Protegida: el sistema no la borrará para liberar espacio.' : 'Sin protección: el sistema podría borrarla si se queda sin espacio.'}`;
  $('verLbl').textContent = 'v' + VERSION + (NATIVE ? ' (APK)' : '');
  applyTheme();
  openSheet($('sheetSettings'));
}
function log(msg, reset = false) { const l = $('sLog'); l.hidden = false; if (reset) l.textContent = ''; l.textContent += msg + '\n'; l.scrollTop = l.scrollHeight; }

function wireSettings() {
  $('btnSettings').onclick = openSettings;
  $('btnTheme').onclick = () => { settings.theme = THEMES[(THEMES.indexOf(settings.theme) + 1) % THEMES.length]; applyTheme(); saveSettings(); toast('Fondo ' + THEME_NAME[settings.theme]); };
  document.querySelectorAll('[data-theme-set]').forEach(b => b.onclick = () => { settings.theme = b.dataset.themeSet; applyTheme(); saveSettings(); });
  $('sHaptics').onchange = e => { settings.haptics = e.target.checked; saveSettings(); };
  $('sResume').onchange = e => { settings.resume = e.target.checked; saveSettings(); };
  $('sServer').onchange = e => { settings.ytServer = e.target.value.trim().replace(/\/+$/, ''); saveSettings(); };
  $('sFormat').onchange = e => { settings.ytFormat = e.target.value; saveSettings(); };
  $('sUsePublic').onchange = e => { settings.usePublic = e.target.checked; saveSettings(); };
  $('sYtPreload').onchange = e => { settings.ytPreload = e.target.checked; saveSettings(); };
  $('sClientsUrl').onchange = e => { settings.clientsUrl = e.target.value.trim(); saveSettings(); };
  const lines = v => v.split(/\s+/).map(s => s.trim().replace(/\/+$/, '')).filter(s => /^https?:\/\//.test(s));
  $('sPiped').onchange = e => { settings.pipedList = lines(e.target.value); saveSettings(); };
  $('sInv').onchange = e => { settings.invList = lines(e.target.value); saveSettings(); };

  $('sServerTest').onclick = async () => {
    settings.ytServer = $('sServer').value.trim().replace(/\/+$/, ''); saveSettings();
    if (!settings.ytServer) { $('sServerState').textContent = 'Escribe la dirección primero'; return; }
    $('sServerState').textContent = 'Probando…';
    try { const j = await yt.pingServer(settings.ytServer); $('sServerState').textContent = `Conectado. yt-dlp ${j.yt_dlp || '?'}, motor JS ${j.js_runtime || 'ninguno'}`; }
    catch (e) { $('sServerState').textContent = 'Sin respuesta: ' + (e.message || e); }
  };

  $('sTestNative').onclick = async () => {
    if (!ytn) return;
    log('Probando YouTube directo…', true);
    try {
      const st = await Native.ytdlpStatus();
      log(`Motor yt-dlp ${st.version || '(preparando…)'} · QuickJS ${st.quickjs ? 'sí' : 'NO'}${st.error ? ' · error: ' + st.error : ''}${st.lastUpdate ? ' · actualización: ' + st.lastUpdate : ''}`);
    } catch (e) { log('Motor yt-dlp: ' + (e.message || e)); }
    try {
      const t0 = performance.now();
      const items = await ytn.search('lofi');
      log(`Búsqueda: ${items.length} resultados en ${Math.round(performance.now() - t0)} ms`);
      if (!items.length) { log('YouTube no devolvió resultados.'); return; }
      const vid = items[0].id;
      log(`Probando audio de: ${items[0].title}`);
      let ok = false;
      for await (const c of ytn.candidates(vid, settings.ytFormat !== 'm4a')) {
        log(`Cliente ${c.client}: URL obtenida (${c.kbps} kbps). Probando descarga…`);
        try {
          const r = await fetch(c.url, { headers: { Range: 'bytes=0-65535' } });
          const n = (await r.arrayBuffer()).byteLength;
          log(`  HTTP ${r.status}, ${n} bytes recibidos`);
          if (r.ok && n > 1000) { ok = true; ytn.markGood(c); break; }
        } catch (e) { log('  Error: ' + (e.message || e)); }
      }
      ytn.lastErrors.forEach(e => log('  ' + e));
      log(ok ? 'Resultado: YouTube directo funciona.' : 'Resultado: ningún cliente entregó audio. Toca Actualizar clientes o configura tu servidor yt-dlp.');
      log('Probando video y subtítulos…');
      try {
        const t1 = performance.now();
        const { client, data } = await ytn.playerResponse(vid, { needVideo: true });
        log(`Extracción con ${client.id} en ${((performance.now() - t1) / 1000).toFixed(1)} s`);
        (ytn.lastWarnings || []).forEach(w => log('  aviso: ' + w));
        const f = pickFormats(data, 1080);
        if (f.videos[0]) {
          try {
            const r = await fetch(proxied(f.videos[f.videos.length > 1 ? 1 : 0].f, client.ua), { headers: { Range: 'bytes=0-65535' } });
            const n = (await r.arrayBuffer()).byteLength;
            log(`Video ${f.videos[f.videos.length > 1 ? 1 : 0].label}: HTTP ${r.status}, ${n} bytes`);
          } catch (e) { log('Video: ' + (e.message || e)); }
        }
        log(`Cliente ${client.id}: video ${f.videos.map(v => v.label).join(', ') || 'ninguno'}${f.muxed ? ' · combinado ' + (f.muxed.qualityLabel || '') : ''}`);
        log(`Audio: ${f.audioTracks.map(t => t.name + (t.isDefault ? ' (original)' : '')).join(', ')} · descarga MP4 ${f.dlVideo ? 'sí, ' + (f.dlVideo.qualityLabel || '') : 'no'}`);
        const info = captionInfo(data);
        log(`Subtítulos: ${info.tracks.length} pistas (${info.tracks.map(t => t.lang + (t.asr ? ' auto' : '')).join(', ') || 'ninguna'})`);
        if (info.tracks.length) {
          const subs = await loadSubs(data, client.ua);
          log(`  Original: ${subs.orig ? subs.orig.length + ' líneas' : 'falló ' + (subs.origError || '')} · Español: ${subs.es ? subs.es.length + ' líneas (' + subs.esSource + ')' : 'falló ' + (subs.esError || '')}`);
        }
      } catch (e) { log('Video: ' + (e.message || e) + ' ' + (e.tried || []).join(' · ')); }
    } catch (e) { log('Error: ' + (e.message || e)); }
  };
  $('sQuality').onchange = e => { settings.vQuality = +e.target.value; saveSettings(); };
  $('sSubs').onchange = e => { settings.vSubs = e.target.value; saveSettings(); };
  $('sDubAuto').onchange = e => { settings.dubAuto = e.target.checked; saveSettings(); };
  $('sDubYt').onchange = e => { settings.dubYtTrack = e.target.checked; saveSettings(); };
  $('sDubRate').onchange = e => { settings.dubRate = +e.target.value; saveSettings(); };
  $('sDubOrig').onchange = e => { settings.dubOrig = +e.target.value; saveSettings(); };
  $('sDubVoice').onchange = async e => { settings.dubVoice = e.target.value; saveSettings(); if (Native) { try { await Native.ttsSetVoice({ name: settings.dubVoice }); } catch {} } };
  $('sDubTest').onclick = async () => {
    if (!(await ensureVoice())) return;
    Native.ttsSpeak({ text: 'Hola JC, así suena el doblaje en español latino de tus videos.', rate: settings.dubRate || 1, flush: true, id: 'test' }).catch(e => toast(e.message || 'Error de voz'));
  };
  if (!NATIVE && IS_IOS && $('sAshellBox')) {
    $('sAshellBox').classList.remove('hidden');
    $('sAshellName').value = settings.ashellShortcut || 'YT_DOWNLOADER';
    $('sAshellName').onchange = () => { settings.ashellShortcut = $('sAshellName').value.trim() || 'YT_DOWNLOADER'; saveSettings(); };
  }
  const ytdlpRefresh = async () => {
    if (!Native || !$('sYtdlpState')) return;
    try {
      const st = await Native.ytdlpStatus();
      $('sYtdlpState').textContent = st.error ? 'Error: ' + st.error
        : st.version ? `yt-dlp ${st.version} · QuickJS ${st.quickjs ? 'listo' : 'falta'}`
        : 'Preparando el motor (la primera vez tarda unos segundos)…';
    } catch (e) { $('sYtdlpState').textContent = 'Motor no disponible: ' + (e.message || e); }
  };
  ytdlpRefresh();
  setTimeout(ytdlpRefresh, 8000);
  if ($('sYtdlpUpdate')) $('sYtdlpUpdate').onclick = async () => {
    const nightly = $('sYtdlpNightly').checked;
    $('sYtdlpState').textContent = 'Actualizando yt-dlp' + (nightly ? ' (nightly)' : '') + '…';
    try {
      const r = await Native.ytdlpUpdate({ nightly });
      ytn?.cache.clear();
      $('sYtdlpState').textContent = (r.status === 'ALREADY_UP_TO_DATE' ? 'Ya estaba al día: ' : 'Actualizado: ') + 'yt-dlp ' + (r.version || '?');
    } catch (e) { $('sYtdlpState').textContent = 'No se pudo actualizar: ' + (e.message || e); }
  };

  $('sUpdateClients').onclick = async () => {
    log('Descargando configuración de clientes…', true);
    try {
      const cfg = await NativeYouTube.fetchRemoteConfig(settings.clientsUrl);
      settings.ytClients = cfg; settings.ytClientsAt = Date.now(); saveSettings();
      log(`Listo: versión ${cfg.version || '?'} con ${cfg.clients.length} clientes (${cfg.clients.map(c => c.id).join(', ')}).`);
    } catch (e) { log('No se pudo actualizar: ' + (e.message || e) + '. Revisa que el repositorio sea público y la dirección.'); }
  };
  $('sDiscover').onclick = async () => {
    log('Consultando listas oficiales de instancias…', true);
    const r = await yt.discover();
    if (r.piped.length) settings.pipedList = r.piped.slice(0, 12);
    if (r.inv.length) settings.invList = r.inv.slice(0, 12);
    saveSettings();
    $('sPiped').value = settings.pipedList.join('\n'); $('sInv').value = settings.invList.join('\n');
    log(`Piped: ${r.piped.length} · Invidious con API: ${r.inv.length}`);
  };
  $('sTestAll').onclick = async () => {
    log('Probando fuentes con la búsqueda "test"…', true);
    if (ytn) { try { const t0 = performance.now(); const it = await ytn.search('test'); log(`✓ YouTube directo  ${Math.round(performance.now() - t0)} ms, ${it.length} resultados`); } catch (e) { log('✗ YouTube directo  ' + (e.message || e)); } }
    await Promise.all(yt.sources().map(async s => {
      const t0 = performance.now();
      try { const items = await yt['_search_' + s.type](s.base, 'test'); log(`✓ ${host(s.base)}  ${Math.round(performance.now() - t0)} ms, ${items.length} resultados`); }
      catch (e) { log(`✗ ${host(s.base)}  ${e.message || e}`); }
    }));
    log('Las fuentes que fallan se saltan solas.');
  };
  $('sDecoder').onclick = async () => {
    try { await loadFFmpeg(m => { $('sDecoderState').textContent = m; }); $('sDecoderState').textContent = 'Listo, disponible sin conexión'; }
    catch (e) { $('sDecoderState').textContent = 'Error: ' + (e.message || e); }
  };
  $('sPersist').onclick = async () => { const ok = await requestPersist(); toast(ok ? 'Biblioteca protegida' : 'El sistema no concedió la protección. Instalar la app ayuda.'); closeSheet($('sheetSettings')); };
  $('sWipe').onclick = async () => {
    closeSheet($('sheetSettings'));
    if (!(await confirmBox('Borrar biblioteca', 'Se borran las pistas importadas, las listas y las descargas de JcMUsiC. Los archivos de tu teléfono no se tocan. No se puede deshacer.', 'Borrar todo'))) return;
    audio.pause(); audio.removeAttribute('src');
    for (const t of [...tracks.values()]) { await Tracks.del(t.id); await Blobs.del(t.id); await Blobs.del('conv:' + t.id); }
    for (const p of playlists) await Playlists.del(p.id);
    tracks.clear(); playlists = []; player.list = []; player.cur = null; view.plId = null;
    setTab(view.tab); updateDisplay(); setMarquee('Biblioteca vacía'); toast('Biblioteca borrada');
  };
}

// Actualiza la configuración de clientes de YouTube en segundo plano una vez al día
async function autoUpdateClients() {
  if (!ytn || !settings.clientsUrl || Date.now() - (settings.ytClientsAt || 0) < 24 * 3600e3) return;
  try { const cfg = await NativeYouTube.fetchRemoteConfig(settings.clientsUrl); settings.ytClients = cfg; settings.ytClientsAt = Date.now(); saveSettings(); }
  catch { settings.ytClientsAt = Date.now() - 20 * 3600e3; }
}

/* ================= Temporizador ================= */
let sleepT = null, sleepEnd = 0, sleepTick = null;
function setSleep(min) {
  clearTimeout(sleepT); clearInterval(sleepTick);
  $('flagSleep').hidden = true; $('timerSub').textContent = 'No';
  if (!min) return;
  sleepEnd = Date.now() + min * 60000;
  const tick = () => { const m = Math.max(0, Math.ceil((sleepEnd - Date.now()) / 60000)); $('timerSub').textContent = `En ${m} min`; $('flagSleep').textContent = `Apagado ${m}′`; $('flagSleep').hidden = false; $('flagSleep').classList.add('on'); };
  tick(); sleepTick = setInterval(tick, 15000);
  sleepT = setTimeout(async () => {
    const v0 = engine.s.volume;
    for (let i = 20; i >= 0; i--) { engine.update({ volume: v0 * i / 20 }); await new Promise(r => setTimeout(r, 500)); }
    audio.pause(); engine.update({ volume: v0 });
    setSleep(0); toast('Temporizador: música detenida');
  }, min * 60000);
  toast(`La música se detendrá en ${min} minutos`);
}

/* ================= Sesión ================= */
let sessT = 0;
function saveSessionSoon() { const now = Date.now(); if (now - sessT < 5000) return; sessT = now; saveSession(); }
function saveSession() {
  if (!player.cur || player.cur.kind === 'yt' || player.cur.kind === 'radio') return;
  kvSet('session', { list: player.list, trackId: player.cur.id, time: audio.currentTime || 0, shuffle: player.shuffle, repeat: player.repeat });
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); else if (!audio.paused) startViz(); });
window.addEventListener('pagehide', saveSession);

/* ================= Bloqueo ================= */
function setLocked(v) {
  locked = v;
  $('lockVeil').hidden = !v;
  $('btnLock').classList.toggle('on', v);
  $('btnLock').innerHTML = icon(v ? 'lock' : 'unlock');
  $('btnLock').setAttribute('aria-label', v ? 'Controles bloqueados' : 'Bloquear controles');
}

/* ================= Eventos ================= */
function wireUI() {
  $('btnPlay').onclick = togglePlay;
  $('btnPrev').onclick = () => { engine.init(); go(-1); };
  $('btnNext').onclick = () => { engine.init(); go(1); };
  $('btnShuffle').onclick = () => {
    player.shuffle = !player.shuffle;
    buildOrder(player.cur ? player.list.indexOf(player.cur.id) : -1);
    updateDisplay(); toast(player.shuffle ? 'Aleatorio activado' : 'Aleatorio desactivado', 1500);
  };
  $('btnRepeat').onclick = () => { player.repeat = (player.repeat + 1) % 3; updateDisplay(); toast(['Repetir desactivado', 'Repetir toda la lista', 'Repetir esta canción'][player.repeat], 1500); };
  $('vfdTime').onclick = () => { settings.remain = !settings.remain; saveSettings(); updateTime(true); };
  viz.onclick = () => { settings.vizMode = (settings.vizMode + 1) % 3; saveSettings(); peaks.fill(0); levels.fill(0); drawViz(performance.now(), true); startViz(); };
  $('btnTimer').onclick = () => menu('Apagar la música en', [0, 15, 30, 45, 60, 90].map(m => ({ icon: 'timer', label: m ? `${m} minutos` : 'Desactivar', action: () => setSleep(m) })));

  seekSlider = new Slider($('seek'), {
    mode: 'absolute', min: 0, max: 1000, step: 1, value: 0, def: 0, label: 'Posición',
    format: v => fmt(v / 1000 * (audio.duration || 0)),
    onInput: () => updateTime(), onCommit: v => { const d = curDur(); if (!isFinite(d)) return; if (player.embed) ytp.seekTo(v / 1000 * d, true); else audio.currentTime = v / 1000 * d; },
  });
  $('seek').classList.add('seekbar');

  // Bloqueo: un toque bloquea, desbloquear exige mantener presionado
  $('btnLock').onclick = () => { if (!locked) { setLocked(true); buzz(15); } };
  let holdT;
  const ub = $('btnUnlock');
  ub.addEventListener('pointerdown', e => { ub.setPointerCapture(e.pointerId); ub.classList.add('holding'); holdT = setTimeout(() => { buzz(25); setLocked(false); ub.classList.remove('holding'); }, 800); });
  ['pointerup', 'pointercancel'].forEach(ev => ub.addEventListener(ev, () => { clearTimeout(holdT); ub.classList.remove('holding'); }));

  document.querySelectorAll('[data-lib]').forEach(b => b.onclick = () => { settings.libView = b.dataset.lib; saveSettings(); $('filter').value = ''; renderTracks(); });
  document.querySelectorAll('.tab').forEach(b => b.onclick = () => { if (b.dataset.tab === 'lists' && view.tab === 'lists') view.plId = null; setTab(b.dataset.tab); });
  $('btnAdd').onclick = () => $('fileInput').click();
  $('btnScan').onclick = scanDevice;
  $('btnSort').onclick = sortMenu;
  $('fileInput').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  $('filter').addEventListener('input', renderTracks);
  $('btnListBack').onclick = () => { view.plId = null; setTab('lists'); };
  $('btnListMenu').onclick = () => { const pl = curPlaylist(); if (pl) listMenu(pl); };
  $('btnNewList').onclick = async () => {
    const name = await askText('Nueva lista', 'Nombre de la lista', '', 'Crear');
    if (!name) return;
    const p = { id: 'pl:' + uid(), name, trackIds: [], created: Date.now() };
    playlists.push(p); await Playlists.put(p); view.plId = p.id; setTab('lists');
  };
  $('lists').addEventListener('click', e => {
    const li = e.target.closest('li[data-pl]'); if (!li) return;
    const pl = playlists.find(p => p.id === li.dataset.pl); if (!pl) return;
    if (e.target.closest('[data-plmenu]')) { listMenu(pl); return; }
    view.plId = pl.id; $('filter').value = ''; setTab('lists');
  });

  const ul = $('tracks');
  ul.addEventListener('click', e => {
    const emp = e.target.closest('[data-empty]');
    if (emp) { emp.dataset.empty === 'scan' ? scanDevice() : $('fileInput').click(); return; }
    const li = e.target.closest('li[data-id]'); if (!li) return;
    if (e.target.closest('[data-menu]')) { trackMenu(li.dataset.id); return; }
    playFromView(li.dataset.id);
  });
  ul.addEventListener('contextmenu', e => { const li = e.target.closest('li[data-id]'); if (li) { e.preventDefault(); trackMenu(li.dataset.id); } });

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
    if (e.target.closest('[data-fav]')) { toggleFav(li.dataset.rid); return; }
    playStation(li.dataset.rid);
  });

  $('ytForm').onsubmit = e => { e.preventDefault(); $('ytQuery').blur(); ytSearch($('ytQuery').value.trim()); };
  $('ytResults').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const x = ytItems[+b.closest('li').dataset.i]; if (!x) return;
    if (b.dataset.act === 'play') ytPlay(x);
    else if (b.dataset.act === 'watch') vp.openYouTube(x);
    else ytMore(x);
  });
  $('ytFeed').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const x = home.items[+b.closest('li').dataset.i]; if (!x) return;
    if (b.dataset.act === 'watch') { home.learn(x, 1); vp.openYouTube(x); }
    else if (b.dataset.act === 'play') { home.learn(x, 1); ytPlay(x); }
    else ytMore(x, true);
  });
  $('ytChips').addEventListener('click', e => {
    const b = e.target.closest('[data-f]'); if (!b) return;
    const f = b.dataset.f;
    if (f === 'edit') return editTopics();
    if (f === 'refresh') return loadHome(true);
    home.setFilter(f); renderHome(); $('ytFeed').scrollTop = 0;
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

  document.addEventListener('pointerdown', e => { if (e.target.closest('button, .sl, .switch, li[data-id]')) buzz(8); }, { passive: true });
  document.addEventListener('input', e => { if (e.target.matches('input[type=search], input[type=url], input:not([type]), textarea')) buzz(4); });

  document.addEventListener('keydown', e => {
    if (e.target.closest('input, textarea, select') || locked) return;
    const k = e.key;
    const map = {
      ' ': togglePlay, ArrowRight: () => { audio.currentTime += 5; }, ArrowLeft: () => { audio.currentTime -= 5; },
      ArrowUp: () => { engine.update({ volume: clamp(engine.s.volume + 0.05, 0, 1) }); afterDsp(true); },
      ArrowDown: () => { engine.update({ volume: clamp(engine.s.volume - 0.05, 0, 1) }); afterDsp(true); },
      n: () => go(1), p: () => go(-1),
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => { e.preventDefault(); if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files); });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { updateTime(true); drawCurve(); drawViz(performance.now(), true); }, 120); });

  ['sheetSound', 'sheetVolume', 'sheetMenu', 'sheetSettings'].forEach(id => wireSheet($(id)));
}

/* ================= Panel de listas arrastrable ================= */
// Arrastra la manija hacia arriba: la lista cubre el reproductor hasta donde quieras. Se recuerda la altura.
function liftMax() { return Math.max(0, $('deck').offsetHeight - 8); }
function applyLift(ratio, animate) {
  const lib = $('lib');
  if (matchMedia('(min-width: 980px)').matches) { lib.style.removeProperty('--lift'); lib.classList.remove('lifted'); return; }
  ratio = clamp(ratio, 0, 1);
  lib.classList.toggle('anim', !!animate);
  lib.style.setProperty('--lift', Math.round(ratio * liftMax()) + 'px');
  lib.classList.toggle('lifted', ratio > 0.02);
  $('libGrab').setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
}
function wireLift() {
  const g = $('libGrab');
  let y0 = null, r0 = 0, moved = false, lastTap = 0;
  g.addEventListener('pointerdown', e => { y0 = e.clientY; r0 = settings.libLift || 0; moved = false; g.setPointerCapture(e.pointerId); });
  g.addEventListener('pointermove', e => {
    if (y0 === null) return;
    const dy = y0 - e.clientY;
    if (Math.abs(dy) > 4) moved = true;
    const max = liftMax() || 1;
    settings.libLift = clamp(r0 + dy / max, 0, 1);
    applyLift(settings.libLift, false);
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    if (!moved) {
      // Toque: alterna entre abajo y arriba del todo
      settings.libLift = (settings.libLift || 0) > 0.5 ? 0 : 1;
      applyLift(settings.libLift, true);
    } else {
      // Queda donde lo sueltas; muy cerca de los extremos se acomoda
      if (settings.libLift < 0.06) settings.libLift = 0;
      if (settings.libLift > 0.94) settings.libLift = 1;
      applyLift(settings.libLift, true);
    }
    saveSettings();
  };
  g.addEventListener('pointerup', end);
  g.addEventListener('pointercancel', end);
  g.addEventListener('keydown', e => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); settings.libLift = clamp((settings.libLift || 0) + (e.key === 'ArrowUp' ? 0.1 : -0.1), 0, 1); applyLift(settings.libLift, true); saveSettings(); }
  });
  window.addEventListener('resize', () => applyLift(settings.libLift || 0, false));
  applyLift(settings.libLift || 0, false);
}

/* ================= Inicio ================= */
function initHome() {
  home = new YtHome({
    search: searchItems, settings: () => settings, save: saveSettings, kvGet, kvSet, toast,
    artists: () => [...new Set([...tracks.values()].map(t => (t.artist || '').trim()).filter(a => a && a.length > 1 && !/desconocido|unknown|enlace pegado/i.test(a)))],
  });
}
function initVideo() {
  vlib = new VideoLibrary({
    native: Native, ytn, kvGet, kvSet, settings: () => settings, toast, confirm: confirmBox, menu, fmt, esc, icon, ashell: IS_IOS && !NATIVE ? ashellDownload : null,
    onChange: fromProgress => renderVideos(fromProgress),
  });
  vp = new VideoPlayer({
    native: Native, ytn, settings: () => settings, save: saveSettings, toast, menu, fmt, esc, icon, hydrate: hydrateIcons, lib: vlib, ensureVoice, ashell: IS_IOS && !NATIVE ? ashellDownload : null,
    pauseMusic: () => { try { if ((audio.src && !audio.paused) || (player.embed && embedState() === 1)) togglePlay(); } catch {} },
  });
  if (Native) Native.on('tts', ev => vp.dubber?.ttsEvent(ev));
  // Botón Atrás de Android: cierra primero el menú abierto, luego el video
  window.__jcBack = () => {
    if (document.documentElement.classList.contains('sheet-open')) { closeSheet(null); return true; }
    return vp.back();
  };
}

async function init() {
  document.documentElement.classList.toggle('is-native', NATIVE);
  hydrateIcons();
  const saved = await kvGet('settings', null);
  if (saved) settings = { ...structuredClone(DEFAULT_SETTINGS), ...saved };
  const dsp = await kvGet('dsp', null);
  if (dsp) engine.s = { ...structuredClone(DEFAULT_DSP), ...dsp, eq: (dsp.eq || DEFAULT_DSP.eq).slice(0, 10) };
  buildEq(); buildFx(); renderPresets();
  wireSound(); wireSettings(); wireUI();
  setLocked(false);
  await document.fonts?.ready?.catch?.(() => {});
  applyTheme(); syncDspUI();
  await loadLibrary();
  initVideo();
  initHome();
  wireLift();
  await vlib.load();
  setTab(settings.tab || 'lib');
  updateDisplay();

  if (settings.resume) {
    const s = await kvGet('session', null);
    if (s && s.trackId && tracks.has(s.trackId)) {
      player.list = (s.list || []).filter(id => tracks.has(id));
      if (!player.list.length) player.list = [...viewIds];
      player.shuffle = !!s.shuffle; player.repeat = s.repeat || 0;
      buildOrder(player.list.indexOf(s.trackId));
      playTrack(s.trackId, { autoplay: false, startAt: s.time || 0 });
    }
  }

  const qs = new URLSearchParams(location.search);
  const shared = qs.get('url') || qs.get('text') || qs.get('title');
  if (shared && parseYouTubeId(shared)) { setTab('yt'); $('ytQuery').value = shared; ytSearch(shared); }
  if (shared) history.replaceState(null, '', location.pathname);

  if (!NATIVE && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  autoUpdateClients();
}

init();
window.__retroamp = { engine, player, tracks, yt, ytn, settings: () => settings, setLocked, ashell: ashellDownload };
