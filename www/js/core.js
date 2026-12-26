// JcMUsiC · Base compartida: puente nativo, ajustes, utilidades y avisos
import { kvGet, kvSet } from './db.js';
import { DEFAULT_PIPED, DEFAULT_INVIDIOUS } from './youtube.js';
import { vibrate } from './ui.js';

export const VERSION = window.JC_VERSION || '3.0.0';
export const $ = id => document.getElementById(id);
export const Cap = window.Capacitor;
export const NATIVE = !!(Cap && typeof Cap.isNativePlatform === 'function' && Cap.isNativePlatform());
export const IS_IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Versión web en iPhone o iPad
export const IOS_WEB = IS_IOS && !NATIVE;
export const STANDALONE = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
// Hasta iOS 17.4 el sistema calla el ecualizador al bloquear la pantalla: ahí la música sigue por un reproductor simple
const iosV = /OS (\d+)_(\d+)/.exec(navigator.userAgent);
export const IOS_OLD_AUDIO = IOS_WEB && !!iosV && (+iosV[1] < 17 || (+iosV[1] === 17 && +iosV[2] < 5));
// Sin esto, iOS trata el sonido como un efecto: lo calla el interruptor de silencio y se corta con la pantalla bloqueada
try { if (IOS_WEB && navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}

const NATIVE_METHODS = ['scan', 'startService', 'stopService', 'media', 'bars', 'radioMeta', 'ttsInit', 'ttsSetVoice', 'ttsSpeak', 'ttsStop',
  'dlStart', 'dlCancel', 'mediaDelete', 'mediaExists', 'fullscreen', 'keepAwake', 'serverInfo', 'ytdlpInfo', 'ytdlpStatus', 'ytdlpUpdate', 'output', 'openBluetooth'];
export const Native = NATIVE && typeof Cap.nativePromise === 'function' ? {
  ...Object.fromEntries(NATIVE_METHODS.map(m => [m, o => Cap.nativePromise('RetroNative', m, o || {})])),
  on: (ev, cb) => { try { Cap.addListener('RetroNative', ev, cb); } catch (e) { console.warn('listener', ev, e); } },
} : null;

/* ---------- Servidor interno (127.0.0.1): música del teléfono sin copiarla a la memoria, y carátulas ---------- */
let srvP = null;
export let server = null;
export function initServer() {
  if (!Native) return Promise.resolve(null);
  srvP ||= Native.serverInfo().then(r => { if (r && r.port) server = { base: `http://127.0.0.1:${r.port}`, k: r.key }; return server; }).catch(() => null);
  return srvP;
}
export const mediaUrl = uri => server ? `${server.base}/media?k=${server.k}&uri=${encodeURIComponent(uri)}` : '';
export const artUrl = (uri, size) => server ? `${server.base}/art?k=${server.k}&s=${size}&uri=${encodeURIComponent(uri)}` : '';

/* ---------- Ajustes ---------- */
export const DEFAULT_SETTINGS = {
  theme: 'dark', haptics: true, resume: true,
  ytServer: '', ytPriority: 'server', ytFormat: 'opus', usePublic: !NATIVE,
  pipedList: DEFAULT_PIPED, invList: DEFAULT_INVIDIOUS,
  clientsUrl: 'https://raw.githubusercontent.com/juancnr25/retroamp-apk/main/yt-clients.json',
  ytClients: null, ytClientsAt: 0, visitor: null, visitorAt: 0,
  vizMode: 0, customPresets: {}, libSort: 'added', remain: false, page: 'home',
  ytPreload: true, radioFavs: [], radioFilter: 'all', radioGood: {}, radioNote: false, installSeen: false, libView: 'songs',
  ashellShortcut: 'YT_DOWNLOADER', ashellAudio: 'mp3',
  vQuality: 1080, vSubs: 'auto', dubAuto: true, dubYtTrack: true, dubVoice: '', dubRate: 1, dubOrig: 15,
  ytTopics: null, ytWeights: {}, ytSeen: [], ytHidden: [],
  outs: {}, outManual: '',
  xfade: 0, online: true, stage: 'auto', hiddenDev: [], speed: 1,
};
export const settings = structuredClone(DEFAULT_SETTINGS);
export async function loadSettings() {
  const saved = await kvGet('settings', null);
  if (saved) Object.assign(settings, saved);
  // La 2.x guardaba otras claves de navegación
  if (saved && !('page' in saved)) {
    settings.page = { lib: 'lib', lists: 'lib', radio: 'radio', yt: 'yt', vid: 'lib' }[saved.tab] || 'home';
    settings.libView = saved.tab === 'lists' ? 'lists' : saved.tab === 'vid' ? 'videos' : ({ music: 'songs', yt: 'yt', radios: 'radios' }[saved.libView] || 'songs');
    delete settings.tab; delete settings.libLift;
  }
}
let saveT = null;
export function saveSettings() { clearTimeout(saveT); saveT = setTimeout(flushSettings, 150); }
export function flushSettings() { clearTimeout(saveT); saveT = null; return kvSet('settings', settings); }

/* ---------- Eventos entre módulos ---------- */
const subs = {};
export const on = (ev, fn) => { (subs[ev] ||= []).push(fn); };
export const emit = (ev, data) => { for (const fn of subs[ev] || []) { try { fn(data); } catch (e) { console.error(ev, e); } } };

/* ---------- Utilidades ---------- */
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const extOf = n => { const m = /\.([a-z0-9]{1,5})$/i.exec(n || ''); return m ? m[1].toLowerCase() : ''; };
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
export function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
export function fmtLong(sec) {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h} h ${m} min` : `${m} min`;
}
export const fmtSize = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : (b / 1048576).toFixed(b < 10485760 ? 1 : 0) + ' MB';
export const host = u => { try { return new URL(u).host; } catch { return u; } };
export const cssVar = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
export const MIME = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', wav: 'audio/wav', webm: 'audio/webm', weba: 'audio/webm' };
export const buzz = (ms = 8) => vibrate(settings.haptics, ms);

/* ---------- Avisos ---------- */
let toastT;
export function toast(msg, ms = 2800, action = null) {
  const t = $('toast');
  t.textContent = '';
  const span = document.createElement('span'); span.textContent = msg; t.appendChild(span);
  t.classList.toggle('has-act', !!action);
  if (action) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = action.label;
    b.onclick = () => { t.hidden = true; action.run(); };
    t.appendChild(b);
  }
  t.hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.hidden = true; }, ms);
}

/* ---------- HTTP para servicios públicos (en la APK sin CORS, con identificación de la app) ---------- */
export const APP_UA = `JcMUsiC/${VERSION} ( https://github.com/juancnr25/retroamp-apk )`;
export async function getJSON(url, { ms = 12000, headers = {} } = {}) {
  if (NATIVE) {
    const r = await Cap.nativePromise('CapacitorHttp', 'request', { url, method: 'GET', headers: { 'User-Agent': APP_UA, Accept: 'application/json', ...headers }, responseType: 'text', connectTimeout: ms, readTimeout: ms });
    if (r.status !== 200) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
  }
  const ac = new AbortController(); const t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal, headers });
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    return await r.json();
  } finally { clearTimeout(t); }
}
export async function getBlob(url, ms = 20000) {
  if (NATIVE) {
    // Android no sigue redirecciones que cambian entre https y http (Cover Art Archive las usa): se siguen aquí
    let r;
    for (let hop = 0; hop < 6; hop++) {
      r = await Cap.nativePromise('CapacitorHttp', 'request', { url, method: 'GET', headers: { 'User-Agent': APP_UA }, responseType: 'blob', connectTimeout: ms, readTimeout: ms, disableRedirects: true });
      const loc = r.status >= 300 && r.status < 400 && Object.entries(r.headers || {}).find(([k]) => k.toLowerCase() === 'location')?.[1];
      if (!loc) break;
      url = new URL(loc, url).href.replace(/^http:/, 'https:');
    }
    if (r.status !== 200 || typeof r.data !== 'string' || r.data.length < 200) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
    const bin = atob(r.data.replace(/\s+/g, '')); const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: 'image/jpeg' });
  }
  const r = await fetch(url, { mode: 'cors' });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
  return r.blob();
}
