// JcMUsiC · Reproducción: cola, dos platinas (cambio sin silencio y fundido), YouTube, radio y controles del sistema
import { Tracks, Blobs, kvGet, kvSet } from './db.js';
import { AudioEngine } from './engine.js';
import { transcode, RARE_EXT } from './decoder.js';
import { YouTube } from './youtube.js';
import { NativeYouTube, BUILTIN_CONFIG, nativeAvailable } from './ytnative.js';
import { Radios, radioSources } from './radio.js';
import { $, Cap, NATIVE, Native, IS_IOS, settings, saveSettings, server, mediaUrl, emit, on, toast, host, MIME, clamp } from './core.js';
import { tracks, info, saveTrack, countPlay, isFavTrack, toggleFavTrack, changed } from './library.js';
import { coverUrl, artData, findArt } from './art.js';

const els = [$('audioA'), $('audioB')];
export const engine = new AudioEngine(els);
// En iPhone el segundo reproductor necesitaría otro toque del usuario para sonar: ahí se usa uno solo
const DUAL = !(IS_IOS && !NATIVE);
const A = () => engine.el;

export const yt = new YouTube(() => settings);
export const ytn = nativeAvailable() ? new NativeYouTube(
  () => (settings.ytClients && Array.isArray(settings.ytClients.clients)) ? settings.ytClients : BUILTIN_CONFIG,
  v => { settings.visitor = v; settings.visitorAt = Date.now(); saveSettings(); },
  () => (settings.visitor && Date.now() - settings.visitorAt < 6 * 3600e3) ? settings.visitor : null,
  // Motor principal: yt-dlp + QuickJS dentro de la APK
  Native ? async (id, clients) => JSON.parse((await Native.ytdlpInfo({ id, clients: clients || '' })).json) : null,
) : null;
export const radios = new Radios();

export const player = {
  queue: [], orig: [], pos: -1, shuffle: false, repeat: 0, cur: null, ctx: '',
  kbps: 0, token: 0, loading: false, buffering: false, stopped: false, raw: false, embed: false,
  cold: false, resumeAt: 0, status: '',
};
const status = s => { player.status = s; emit('status', s); };
const ytMsg = s => emit('ytmsg', s);
const changedState = () => { emit('state'); publish(); };

/* ================= Cola ================= */
const shuffled = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export function playList(ids, start = 0, ctx = '') {
  ids = ids.filter(id => tracks.has(id));
  if (!ids.length) return;
  engine.init(); engine.resume();
  start = clamp(start, 0, ids.length - 1);
  player.orig = [...ids]; player.ctx = ctx;
  if (player.shuffle) { player.queue = [ids[start], ...shuffled(ids.filter((_, i) => i !== start))]; player.pos = 0; }
  else { player.queue = [...ids]; player.pos = start; }
  emit('queue');
  playTrack(player.queue[player.pos]);
}
export function shuffleList(ids, ctx = '') {
  if (!ids.length) return;
  player.shuffle = true;
  playList(ids, Math.floor(Math.random() * ids.length), ctx);
}
export function playAt(i) {
  if (i < 0 || i >= player.queue.length) return;
  engine.init(); engine.resume();
  player.pos = i;
  playTrack(player.queue[i]);
}
const queueChanged = () => { dropStandby(); emit('queue'); saveSession(); };
export function playNext(ids) {
  if (!player.cur || player.cur.kind === 'radio') { playList(ids); return; }
  player.queue.splice(player.pos + 1, 0, ...ids); player.orig.push(...ids);
  queueChanged(); toast(ids.length === 1 ? 'Sonará a continuación' : `${ids.length} canciones sonarán a continuación`, 1800);
}
export function enqueue(ids) {
  if (!player.cur || player.cur.kind === 'radio') { playList(ids); return; }
  player.queue.push(...ids); player.orig.push(...ids);
  queueChanged(); toast(ids.length === 1 ? 'Agregada al final de la cola' : `${ids.length} canciones al final de la cola`, 1800);
}
export function removeAt(i) {
  if (i === player.pos || i < 0 || i >= player.queue.length) return null;
  const [id] = player.queue.splice(i, 1);
  const k = player.orig.lastIndexOf(id); if (k >= 0) player.orig.splice(k, 1);
  if (i < player.pos) player.pos--;
  queueChanged();
  return () => { const at = Math.min(i, player.queue.length); player.queue.splice(at, 0, id); player.orig.push(id); if (at <= player.pos) player.pos++; queueChanged(); };
}
export function moveInQueue(from, to) {
  const q = player.queue; if (from === to || !q[from]) return;
  const [id] = q.splice(from, 1); q.splice(to, 0, id);
  if (from === player.pos) player.pos = to;
  else if (from < player.pos && to >= player.pos) player.pos--;
  else if (from > player.pos && to <= player.pos) player.pos++;
  if (!player.shuffle) player.orig = [...q];
  queueChanged();
}
export function clearUpcoming() { player.queue.length = player.pos + 1; player.orig = [...player.queue]; queueChanged(); }
export function toggleShuffle() {
  player.shuffle = !player.shuffle;
  const id = player.cur?.id;
  if (player.queue.length) {
    if (player.shuffle) { const rest = [...player.orig]; const k = rest.indexOf(id); if (k >= 0) rest.splice(k, 1); player.queue = id ? [id, ...shuffled(rest)] : shuffled(rest); player.pos = id ? 0 : -1; }
    else { player.queue = [...player.orig]; player.pos = player.queue.indexOf(id); }
  }
  queueChanged(); emit('state');
}
export function cycleRepeat() { player.repeat = (player.repeat + 1) % 3; dropStandby(); saveSession(); emit('state'); }
// Posición siguiente sin modificar nada: la usan el salto, la preparación anticipada y la vista de cola
export function peek(dir = 1) {
  const n = player.queue.length;
  if (!n) return -1;
  const wrap = player.repeat === 1 || player.cur?.kind === 'radio';
  const p = player.pos + dir;
  if (p >= n) return wrap ? 0 : -1;
  if (p < 0) return wrap ? n - 1 : 0;
  return p;
}
on('removed', dead => {
  if (!dead) { hardStop(); return; }
  const cur = player.cur?.id;
  player.orig = player.orig.filter(id => !dead.has(id));
  const before = player.queue.slice(0, Math.max(0, player.pos)).filter(id => !dead.has(id)).length;
  player.queue = player.queue.filter(id => !dead.has(id));
  if (cur && dead.has(cur)) { player.pos = before - 1; if (player.queue.length) { const p = Math.min(before, player.queue.length - 1); const was = isPlaying(); player.pos = p; playTrack(player.queue[p], { autoplay: was }); } else hardStop(); }
  else player.pos = cur ? before : -1;
  queueChanged();
});
function hardStop() {
  player.token++; dropStandby(); stopRaw(); destroyHls(); if (player.embed) stopEmbed();
  els.forEach((el, i) => { el.pause(); release(i); });
  Object.assign(player, { queue: [], orig: [], pos: -1, cur: null, loading: false, cold: false, status: '' });
  emit('queue'); emit('track'); emit('state');
  if (Native) Native.stopService().catch(() => {});
}

/* ================= Carga de audio en una platina ================= */
const objUrls = [null, null];
function release(i) {
  const el = els[i];
  if (el.getAttribute('src')) { el.removeAttribute('src'); el.load(); }
  if (objUrls[i]) { URL.revokeObjectURL(objUrls[i]); objUrls[i] = null; }
}
function objUrl(i, blob) {
  if (objUrls[i]) URL.revokeObjectURL(objUrls[i]);
  return objUrls[i] = URL.createObjectURL(blob);
}
function loadSrc(url, timeout = 20000, i = engine.active) {
  const el = els[i];
  return new Promise((resolve, reject) => {
    const ok = () => { done(); resolve(); };
    const bad = () => { const err = el.error; done(); reject(new Error(err ? `código ${err.code}` : 'error')); };
    const to = setTimeout(() => { done(); reject(new Error('sin respuesta')); }, timeout);
    function done() { clearTimeout(to); el.removeEventListener('canplay', ok); el.removeEventListener('loadedmetadata', ok); el.removeEventListener('error', bad); }
    el.addEventListener('canplay', ok);
    el.addEventListener('loadedmetadata', ok);
    el.addEventListener('error', bad);
    el.src = url;
    el.load();
    const rate = player.cur?.kind === 'radio' && i === engine.active ? 1 : settings.speed || 1;
    el.defaultPlaybackRate = rate; el.playbackRate = rate;
  });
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
  const out = await transcode(blob, t.name || ('audio.' + (t.ext || 'bin')), msg => status(msg));
  if (t.kind === 'local') {
    const prev = await Blobs.get(t.id);
    await Blobs.put({ id: t.id, blob: out, cover: prev?.cover || null });
    t.converted = true; t.size = out.size; t.mime = 'audio/flac';
  } else { await Blobs.put({ id: 'conv:' + t.id, blob: out }); t.converted = true; }
  await Tracks.put(t);
  return out;
}
const rare = t => RARE_EXT.includes(t.ext) && !t.converted;
async function loadLocal(t, i, alive) {
  // Música del teléfono: el servidor interno la entrega por tramos. Empieza al instante y no ocupa memoria.
  if (t.kind === 'device' && server && !t.converted && !rare(t)) {
    try { await loadSrc(mediaUrl(t.uri), 12000, i); return; } catch (e) { if (!alive()) return; console.warn('servidor interno', e.message); }
  }
  let blob = await blobFor(t);
  if (!alive()) return;
  if (rare(t)) blob = await convertAndStore(t, blob);
  if (!alive()) return;
  try { await loadSrc(objUrl(i, blob), 20000, i); }
  catch (e) {
    if (t.converted || !alive()) throw e;
    toast('Formato no nativo: lo convierto con el decodificador universal…', 4000);
    blob = await convertAndStore(t, blob);
    if (alive()) await loadSrc(objUrl(i, blob), 20000, i);
  }
}

/* ================= Reproducir una canción ================= */
let fails = 0, counted = false, heard = 0, lastT = 0, measured = null;
function beginTrack() { counted = false; heard = 0; lastT = 0; measured = null; }
function noteLoudness() {
  const t = player.cur;
  if (measured === null || !t || t.kind === 'radio' || Number.isFinite(t.lufs)) return;
  t.lufs = measured;
  if (t.kind !== 'yt' || t.kept) Tracks.put(t).catch(() => {});
}
export async function playTrack(id, { autoplay = true, startAt = 0 } = {}) {
  const t = tracks.get(id); if (!t) return;
  noteLoudness();
  const token = ++player.token;
  const alive = () => token === player.token;
  Object.assign(player, { cur: t, kbps: 0, loading: true, buffering: false, stopped: false, cold: false, resumeAt: 0 });
  beginTrack();
  dropStandby();
  emit('track'); status('Cargando…'); emit('state');
  // Detiene con un fundido la canción anterior mientras carga la nueva: así su final no salta a otra pista
  await softPause();
  if (!alive()) return;
  stopRaw();
  if (player.embed && !(t.kind === 'yt' && !NATIVE && !settings.ytServer)) stopEmbed();
  else if (player.embed) { try { ytp.pauseVideo(); } catch {} }
  if (t.kind !== 'radio') destroyHls();
  engine.setLevel(engine.active, t.kind === 'radio' ? null : t.lufs);
  try {
    if (t.kind === 'yt') await playYouTube(t, token);
    else if (t.kind === 'radio') await playRadio(t, token);
    else {
      await loadLocal(t, engine.active, alive);
      if (!alive()) return;
      if (!t.duration && isFinite(A().duration)) { t.duration = A().duration; saveTrack(t); }
      player.kbps = t.size && t.duration ? Math.round(t.size * 8 / t.duration / 1000) : 0;
    }
    if (!alive()) return;
    if (startAt && t.kind !== 'radio' && !player.embed) { try { A().currentTime = startAt; } catch {} }
    player.loading = false; fails = 0;
    status(''); changedState(); saveSession();
    if (autoplay && !player.raw && !player.embed) await doPlay();
    prefetchNextYouTube();
    if (t.kind === 'local' || t.kind === 'device') setTimeout(() => { if (alive() && isPlaying()) findArt(t); }, 4000);
  } catch (e) {
    if (!alive()) return;
    player.loading = false;
    console.warn(e);
    const p = peek(1);
    fails++;
    status('No se pudo cargar'); changedState();
    // Una canción dañada no corta la música: se avisa y sigue la próxima (hasta tres seguidas)
    if (autoplay && t.kind !== 'radio' && p >= 0 && p !== player.pos && fails < 4) {
      toast(`No se pudo abrir "${info(t).title}". Sigue la próxima.`, 4000);
      setTimeout(() => { if (alive()) playAt(p); }, 1200);
    } else toast(e.message || String(e), 6000);
  }
}

/* ================= Próxima canción lista en la otra platina ================= */
const standby = { id: null, qpos: -1, deck: -1, ready: false, n: 0 };
let fading = null;
function dropStandby() {
  standby.n++;
  if (standby.deck >= 0 && standby.deck !== engine.active) { els[standby.deck].pause(); release(standby.deck); }
  Object.assign(standby, { id: null, qpos: -1, deck: -1, ready: false });
}
function endFade() {
  if (!fading) return;
  clearTimeout(fading.to); els[fading.deck].pause(); release(fading.deck); fading = null;
}
async function prepareStandby(p) {
  const id = player.queue[p], t = tracks.get(id);
  if (!t || t.kind === 'radio' || rare(t)) return;
  if (t.kind === 'yt' && !ytCache.has(t.ytId)) return;
  endFade();
  const n = ++standby.n, d = 1 - engine.active;
  Object.assign(standby, { id, qpos: p, deck: d, ready: false });
  try {
    if (t.kind === 'yt') await loadSrc(objUrl(d, ytCache.get(t.ytId).blob), 15000, d);
    else await loadLocal(t, d, () => n === standby.n);
    if (n !== standby.n) return;
    engine.setLevel(d, t.lufs);
    standby.ready = true;
  } catch { if (n === standby.n) dropStandby(); }
}
function takeStandby(p, sec) {
  const t = tracks.get(player.queue[p]), d = standby.deck, old = engine.active;
  noteLoudness();
  player.token++;
  Object.assign(standby, { id: null, qpos: -1, deck: -1, ready: false }); standby.n++;
  if (sec > 0) { engine.crossfade(d, sec); fading = { deck: old, to: setTimeout(endFade, sec * 1000 + 250) }; }
  else { engine.switchDeck(d); setTimeout(() => { if (engine.active === d) release(old); }, 400); }
  Object.assign(player, { pos: p, cur: t, loading: false, buffering: false, stopped: false, kbps: t.kind === 'yt' ? ytCache.get(t.ytId)?.kbps || 0 : t.size && t.duration ? Math.round(t.size * 8 / t.duration / 1000) : 0 });
  beginTrack();
  const token = player.token;
  els[d].play().catch(() => { if (token === player.token) playTrack(t.id); });
  if (engine.ready) engine.fadeTo(1, 0);
  status(''); emit('track'); changedState(); saveSession(); prefetchNextYouTube();
  if (t.kind !== 'yt') setTimeout(() => { if (token === player.token && isPlaying()) findArt(t); }, 4000);
}
function watchEnd() {
  const el = A(), t = player.cur;
  if (!DUAL || !t || t.kind === 'radio' || player.loading || player.raw || player.embed || player.repeat === 2 || el.paused || !isFinite(el.duration)) return;
  const left = (el.duration - el.currentTime) / (el.playbackRate || 1);
  const x = settings.xfade || 0;
  if (left > Math.max(20, x + 12)) return;
  const p = peek(1);
  if (p < 0 || p === player.pos || sleep.end) return;
  if (standby.id !== player.queue[p] || standby.qpos !== p) { prepareStandby(p); return; }
  const next = tracks.get(standby.id);
  if (x > 0 && standby.ready && left <= x && el.duration > x * 2 + 8 && (next.duration || 0) > x * 2 + 8) takeStandby(p, Math.max(0.5, left - 0.1));
}
function advance() {
  if (sleep.end) { setSleep(0); stop(); toast('Apagado automático: terminó la canción'); return; }
  if (player.repeat === 2) { beginTrack(); if (player.embed) { ytp.seekTo(0, true); ytp.playVideo(); } else { A().currentTime = 0; doPlay(); } return; }
  const p = peek(1);
  if (p < 0) { noteLoudness(); changedState(); return; }
  if (standby.ready && standby.id === player.queue[p] && standby.qpos === p) takeStandby(p, 0);
  else playAt(p);
}

export async function* ytCandidates(id) {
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
  if (t.kept) Tracks.put(t);
  emit('track');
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
        if (token === player.token) status(tot ? `Preparando ${Math.round(g / tot * 100)} %` : `Preparando ${(g / 1048576).toFixed(1)} MB`);
      });
      if (token !== player.token) return;
      await loadSrc(objUrl(engine.active, v.blob), 15000);
      player.kbps = v.kbps; applyYtMeta(t, v.meta);
      ytMsg('Sonando desde ' + v.source + (v.kbps ? ` · ${v.kbps} kbps` : '') + ' · sin conexión durante la canción');
      if (!t.duration && isFinite(A().duration)) t.duration = A().duration;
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
    status('Conectando con ' + label + '…');
    try {
      await loadSrc(c.url, c.kind === 'server' ? 30000 : 20000);
      if (c.kind === 'native') ytn.markGood(c); else yt.markGood(c);
      player.kbps = c.kbps || 0; applyYtMeta(t, c.meta);
      ytMsg('Sonando desde ' + label + (c.kbps ? ` · ${c.kbps} kbps` : ''));
      if (!t.duration && isFinite(A().duration)) t.duration = A().duration;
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
  const p = peek(1);
  if (p < 0) return;
  const nt = tracks.get(player.queue[p]);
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
  const el = A();
  return new Promise((resolve, reject) => {
    const h = hls = new Hls({
      enableWorker: true, lowLatencyMode: false, liveSyncDurationCount: 3, maxBufferLength: 40,
      manifestLoadingMaxRetry: 2, levelLoadingMaxRetry: 3, fragLoadingMaxRetry: 4,
      xhrSetup: via ? (xhr, u) => { xhr.open('GET', via(u), true); } : undefined,
    });
    let settled = false;
    const to = setTimeout(() => fail(new Error('sin respuesta')), timeout);
    function cleanup() { clearTimeout(to); el.removeEventListener('canplay', ok); }
    function ok() { if (settled) return; settled = true; cleanup(); resolve(); }
    function fail(e) { if (settled) return; settled = true; cleanup(); if (hls === h) destroyHls(); reject(e); }
    el.addEventListener('canplay', ok);
    h.on(Hls.Events.ERROR, (_, d) => {
      if (!d.fatal) return;
      if (!settled) { fail(new Error('HLS ' + (d.details || d.type))); return; }
      if (d.type === Hls.ErrorTypes.NETWORK_ERROR) h.startLoad();
      else if (d.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
      else setTimeout(() => radioRecover('error'), 1000);
    });
    h.attachMedia(el);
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
  // El servidor interno entrega la señal con ecualizador y con el título de lo que suena
  if (server) r.push({ label: 'app', meta: true, wrap: u => `${server.base}/radio?k=${server.k}&u=${enc(u)}`, hlsWrap: () => pathWrapper('/_radio') });
  if (url.startsWith('https://')) r.push({ label: 'directo', wrap: null, hlsWrap: () => null });
  if (NATIVE) r.push({ label: 'puente', meta: true, streamOnly: !!server, wrap: u => '/_radio?u=' + enc(u), hlsWrap: () => pathWrapper('/_radio') });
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
export const rawAudio = new Audio();
rawAudio.preload = 'none';
function rawActive() { return player.raw && !!rawAudio.src; }
function stopRaw() { if (rawAudio.src) { rawAudio.pause(); rawAudio.removeAttribute('src'); rawAudio.load(); } player.raw = false; }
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
['play', 'pause', 'playing'].forEach(ev => rawAudio.addEventListener(ev, () => { if (player.raw) { changedState(); } }));

async function playRadio(t, token) {
  let srcs = radioSources(t);
  const good = (settings.radioGood || {})[t.uuid];
  if (good) srcs = [...srcs.filter(s => s.url === good.url && s.type === good.type), ...srcs.filter(s => !(s.url === good.url && s.type === good.type))];
  const plan = [];
  for (const s of srcs) for (const r of radioRoutes(s.url)) if (s.type !== 'hls' || !r.streamOnly) plan.push({ s, r });
  const tried = [];
  for (let i = 0; i < plan.length; i++) {
    const { s, r } = plan[i];
    if (token !== player.token) return;
    status(`Sintonizando ${t.title} (${i + 1} de ${plan.length + 1})…`);
    const target = s.type === 'hls' ? null : (r.wrap ? r.wrap(s.url) : s.url);
    try {
      if (s.type === 'hls') { const w = r.hlsWrap(); await loadHls(w ? w(s.url) : s.url, w, 15000); }
      else { destroyHls(); await loadSrc(target, 10000); }
      if (token !== player.token) return;
      return radioOk(t, s, r.meta && s.type !== 'hls');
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
    status(`Sintonizando ${t.title} (modo simple)…`);
    try {
      release(engine.active);
      player.raw = true;
      await rawPlay(s.url);
      if (token !== player.token) { stopRaw(); return; }
      toast('Esta emisora suena sin ecualizador ni efectos (modo simple).', 4000);
      return radioOk(t, s);
    } catch (e) { stopRaw(); tried.push(`${host(s.url)} simple: ${e.message || e}`); }
  }
  console.warn('radio', t.title, tried);
  emit('radioerror', 'Detalle: ' + tried.slice(0, 3).join(' | '));
  if (settings.radioGood?.[t.uuid]) { delete settings.radioGood[t.uuid]; saveSettings(); }
  throw new Error(`${t.title} no responde en este momento. En la pestaña Radio ves el detalle del error.`);
}
function radioOk(t, s, meta = false) {
  player.kbps = t.bitrate || 0;
  radioTries = 0;
  settings.radioGood = { ...(settings.radioGood || {}), [t.uuid]: { url: s.url, type: s.type } };
  saveSettings();
  radios.click(t.uuid);
  startRadioMeta(t, meta);
}
function startRadioMeta(t, meta) {
  clearInterval(metaT);
  t.now = '';
  // Solo la señal que pasa por la app trae el título; por otra vía quedaría uno viejo
  if (!Native || !meta) return;
  const poll = async () => {
    if (player.cur !== t) { clearInterval(metaT); return; }
    try {
      const r = await Native.radioMeta();
      const now = (r && r.title) || '';
      if (now !== t.now) { t.now = now; emit('track'); publish(); }
    } catch {}
  };
  setTimeout(poll, 2500);
  metaT = setInterval(poll, 8000);
}
// Si la radio se corta (red móvil), se reconecta sola hasta 4 veces
let stallT = null;
function radioRecover(reason) {
  const t = player.cur;
  if (!t || t.kind !== 'radio' || player.loading || player.stopped || (A().paused && reason !== 'error')) return;
  if (radioTries >= 4) { toast('La radio se cortó. Toca reproducir para volver a intentar.', 5000); return; }
  radioTries++;
  status(`Reconectando ${t.title} (${radioTries})…`);
  playTrack(t.id);
}

/* ---- YouTube oficial incrustado (versión web sin servidor, por ejemplo iPhone) ----
   YouTube no deja procesar el audio de su reproductor: suena sin ecualizador. */
export let ytp = null;
let ytApi = null, embedTick = null;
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
  emit('embed', false);
}
function onEmbedState(e) {
  const S = window.YT.PlayerState;
  player.buffering = e.data === S.BUFFERING;
  if (e.data === S.PLAYING) {
    player.loading = false; 
    // Enlaces pegados: toma el título real del video
    const t = player.cur;
    try { const d = ytp.getVideoData(); if (t && d && d.title && (t.title || '').startsWith('Video ')) { t.title = d.title; if (d.author) t.artist = d.author; emit('track'); } } catch {}
  }
  if (e.data === S.ENDED) {
    advance(); return;
  }
  changedState();
}
async function playEmbed(t, token) {
  await softPause();
  status('Abriendo YouTube…');
  await loadYtApi();
  if (token !== player.token) return;
  player.embed = true;
  emit('embed', true);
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
  embedTick = setInterval(() => { if (player.embed) emit('time'); }, 500);
  player.kbps = 0;
  ytMsg('Reproductor oficial de YouTube: suena sin ecualizador. Para el modo completo usa la APK o tu servidor yt-dlp.');
  // Si el navegador bloquea el inicio automático, avisa
  setTimeout(() => { if (player.embed && embedState() !== 1 && token === player.token) status('Toca el video para empezar'); }, 3000);
}
export function isPlaying() {
  if (player.embed) return embedState() === 1;
  if (rawActive()) return !rawAudio.paused;
  return !A().paused && !A().ended;
}
export function curTime() {
  if (player.cold) return player.resumeAt;
  if (player.embed) { try { return ytp.getCurrentTime() || 0; } catch { return 0; } }
  return player.loading ? 0 : A().currentTime || 0;
}
export function curDur() {
  if (player.embed) { try { return ytp.getDuration() || NaN; } catch { return NaN; } }
  if (player.cold || player.loading) return player.cur?.duration || NaN;
  return isFinite(A().duration) ? A().duration : player.cur?.duration || NaN;
}
export function seekTo(sec) {
  const d = curDur(); if (player.cur?.kind === 'radio' || !player.cur) return;
  sec = clamp(sec, 0, isFinite(d) ? Math.max(0, d - 0.3) : 1e9);
  lastT = sec;
  if (player.cold) player.resumeAt = sec;
  else if (player.embed) { try { ytp.seekTo(sec, true); } catch {} }
  else { endFade(); try { A().currentTime = sec; } catch {} }
  emit('time'); publish(); saveSession();
}
export function setSpeed(v) {
  settings.speed = v; saveSettings();
  els.forEach((el, i) => { if (i === engine.active && player.cur?.kind === 'radio') return; el.defaultPlaybackRate = v; el.playbackRate = v; });
  if (player.embed) { try { ytp.setPlaybackRate(v); } catch {} }
  changedState();
}

/* ---- Reproducir y pausar con fundido corto (sin clics) ---- */
export async function doPlay() {
  if (player.embed) { try { ytp.playVideo(); } catch {} return; }
  if (player.cold && player.cur) { const at = player.resumeAt; await playTrack(player.cur.id, { startAt: at }); return; }
  engine.init(); await engine.resume();
  if (engine.ready) { engine.fader.gain.cancelScheduledValues(engine.ctx.currentTime); engine.fader.gain.setValueAtTime(0, engine.ctx.currentTime); }
  try { await A().play(); engine.fadeTo(1, 60); }
  catch (e) { engine.fadeTo(1, 0); if (e.name === 'NotAllowedError') toast('Toca reproducir para empezar'); }
}
export async function softPause() {
  if (player.embed && embedState() === 1) { try { ytp.pauseVideo(); } catch {} }
  if (rawActive() && !rawAudio.paused) rawAudio.pause();
  if (A().paused) { endFade(); return; }
  // Con la pantalla apagada Android retrasa los temporizadores: se pausa sin esperar el fundido
  if (engine.ready && engine.ctx.state === 'running' && !document.hidden) { engine.fadeTo(0, 50); await new Promise(r => setTimeout(r, 60)); }
  endFade();
  A().pause();
}
export function go(dir) {
  if (!player.queue.length) return;
  if (dir < 0 && player.cur?.kind !== 'radio' && curTime() > 4) { seekTo(0); return; }
  const p = peek(dir);
  if (p < 0) { stop(); return; }
  if (dir > 0 && standby.ready && standby.id === player.queue[p] && standby.qpos === p && isPlaying()) { takeStandby(p, 0.6); return; }
  playAt(p);
}
export async function stop() {
  player.stopped = true;
  if (player.embed) { try { ytp.pauseVideo(); ytp.seekTo(0, true); } catch {} changedState(); return; }
  await softPause();
  if (player.cur?.kind === 'radio') { destroyHls(); stopRaw(); release(engine.active); clearInterval(metaT); player.cold = true; }
  else { try { A().currentTime = 0; } catch {} }
  changedState();
}
export function togglePlay() {
  if (!player.cur) { emit('needmusic'); return; }
  if (player.embed) { try { embedState() === 1 ? ytp.pauseVideo() : ytp.playVideo(); } catch {} return; }
  engine.init(); engine.resume();
  if (player.cur.kind === 'radio') {
    // En vivo: pausar corta la transmisión; al reanudar se vuelve a sintonizar al momento actual
    if (!A().paused || rawActive() || player.loading) { player.token++; player.loading = false; stop(); return; }
    playTrack(player.cur.id); return;
  }
  if (player.loading) return;
  if (player.cold || !A().getAttribute('src')) { playTrack(player.cur.id, { startAt: player.resumeAt }); return; }
  if (A().paused) doPlay(); else softPause();
}
export const pauseNow = () => { if (isPlaying()) togglePlay(); };

/* ================= Eventos de las platinas ================= */
els.forEach((el, i) => {
  const mine = f => e => { if (i === engine.active) f(e); };
  el.addEventListener('ended', mine(() => { if (!player.loading && player.cur?.kind !== 'radio' && !player.raw) advance(); }));
  el.addEventListener('play', mine(() => { changedState(); startTick(); }));
  el.addEventListener('pause', mine(() => { if (!player.loading && !el.ended) changedState(); }));
  el.addEventListener('timeupdate', mine(() => {
    if (player.loading) return;
    const c = el.currentTime, d = c - lastT;
    if (d > 0 && d < 2.5) heard += d;
    lastT = c;
    if (!counted && player.cur && heard >= Math.min(30, (el.duration || 60) * 0.5)) { counted = true; countPlay(player.cur.id); }
    emit('time'); saveSessionSoon(); watchEnd();
  }));
  el.addEventListener('durationchange', mine(() => { emit('time'); if (!player.loading) publish(); }));
  el.addEventListener('waiting', mine(() => {
    player.buffering = true; emit('state');
    clearTimeout(stallT);
    if (player.cur?.kind === 'radio') stallT = setTimeout(() => radioRecover('stall'), 9000);
  }));
  el.addEventListener('playing', mine(() => { player.buffering = false; clearTimeout(stallT); emit('state'); }));
  el.addEventListener('error', mine(() => { if (player.cur?.kind === 'radio' && !player.loading) setTimeout(() => radioRecover('error'), 1500); }));
});
// Medidor de sonoridad: tres lecturas por segundo mientras suena
let tickT = null;
function startTick() {
  if (tickT) return;
  tickT = setInterval(() => {
    if (A().paused) { clearInterval(tickT); tickT = null; return; }
    if (player.raw || player.embed || fading) return;
    const v = engine.measure();
    if (v !== null) measured = v;
  }, 333);
}

/* ================= Controles del sistema: notificación, pantalla de bloqueo, audífonos ================= */
let pubT = null, art = { id: null, key: '', data: '' };
function publish() { clearTimeout(pubT); pubT = setTimeout(doPublish, 30); }
async function doPublish() {
  const t = player.cur; if (!t) return;
  const live = t.kind === 'radio', i = info(t), playing = isPlaying() || (player.loading && !player.stopped);
  const title = live ? (t.now || i.title) : i.title, artist = live ? (t.now ? i.title : 'En vivo') : i.artist;
  const d = curDur(), c = curTime();
  if (Native) {
    if (art.id !== t.id) {
      art = { id: t.id, key: t.id, data: '' };
      artData(t).then(data => { if (art.id === t.id && data) { art.key = t.id + ':img'; art.data = data; publish(); } });
    }
    const p = { title, artist, album: i.album || (live ? 'Radio' : ''), playing, live, duration: isFinite(d) && !live ? Math.round(d * 1000) : -1, position: Math.round(c * 1000),
      speed: live ? 1 : settings.speed || 1, fav: isFavTrack(t.id), canFav: !live, artKey: art.key, art: art.sent === art.key ? '' : art.data };
    art.sent = art.key;
    Native.media(p).catch(() => {});
    if (playing) Native.startService().catch(() => {});
    return;
  }
  if (!('mediaSession' in navigator)) return;
  let src = null;
  try { src = await coverUrl(t, true); } catch {}
  if (player.cur !== t) return;
  const artwork = [{ src: src || 'icons/icon-512.png', sizes: '512x512' }];
  navigator.mediaSession.metadata = new MediaMetadata({ title: title || 'JcMUsiC', artist, album: i.album || 'JcMUsiC', artwork });
  navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  if (!live && navigator.mediaSession.setPositionState && isFinite(d) && d > 0) { try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: settings.speed || 1 }); } catch {} }
}
on('favs', id => { if (player.cur?.id === id) publish(); });
on('art', id => { if (player.cur?.id === id) { art.id = null; publish(); } });
const REMOTE = {
  play: () => { if (!isPlaying()) togglePlay(); }, pause: () => pauseNow(), stop: () => { pauseNow(); },
  next: () => go(1), prev: () => go(-1), seek: v => seekTo(v / 1000),
  forward: () => seekTo(curTime() + 10), rewind: () => seekTo(curTime() - 10),
  fav: () => { if (player.cur) toggleFavTrack(player.cur.id); },
};
export let onRemote = () => false;            // el reproductor de video atiende primero
export const setRemoteHook = f => { onRemote = f; };
export function initSystemControls() {
  if (Native) { Native.on('media', ev => { if (!onRemote(ev.action) && REMOTE[ev.action]) REMOTE[ev.action](+ev.value || 0); }); return; }
  if (!('mediaSession' in navigator)) return;
  const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch {} };
  h('play', REMOTE.play); h('pause', REMOTE.pause); h('stop', REMOTE.stop);
  h('previoustrack', REMOTE.prev); h('nexttrack', REMOTE.next);
  h('seekbackward', d => seekTo(curTime() - (d.seekOffset || 10)));
  h('seekforward', d => seekTo(curTime() + (d.seekOffset || 10)));
  h('seekto', d => seekTo(d.seekTime));
}

/* ================= Apagado automático ================= */
export const sleep = { at: 0, end: false, t: null };
export function setSleep(v) {
  clearTimeout(sleep.t); sleep.at = 0; sleep.end = false;
  if (v === 'end') { sleep.end = true; dropStandby(); toast('La música se detendrá al terminar esta canción'); }
  else if (v) {
    sleep.at = Date.now() + v * 60000;
    sleep.t = setTimeout(async () => {
      sleep.at = 0;
      engine.fadeTo(0, 9000);
      await new Promise(r => setTimeout(r, 9200));
      pauseNow(); engine.fadeTo(1, 0);
      emit('sleep'); toast('Apagado automático: música detenida');
    }, v * 60000);
    toast(`La música se detendrá en ${v} minutos`);
  }
  emit('sleep');
}

/* ================= Sesión: al abrir la app sigue donde quedó ================= */
let sessT = 0;
function saveSessionSoon() { const now = Date.now(); if (now - sessT < 5000) return; sessT = now; saveSession(); }
export function saveSession() {
  if (!player.cur) return;
  // Las canciones en línea y las radios no están en la biblioteca: se guardan sus datos junto con la cola
  const stubs = {};
  for (const id of player.queue) { const t = tracks.get(id); if (t && (t.kind === 'radio' || (t.kind === 'yt' && !t.kept))) { const { now, ...o } = t; stubs[id] = o; } }
  kvSet('session', { v: 3, queue: player.queue, orig: player.orig, pos: player.pos, trackId: player.cur.id, time: player.cur.kind === 'radio' ? 0 : curTime(), shuffle: player.shuffle, repeat: player.repeat, ctx: player.ctx, stubs }).catch(() => {});
}
export async function restoreSession() {
  if (!settings.resume) return;
  const s = await kvGet('session', null);
  if (!s || !s.trackId) return;
  for (const [id, t] of Object.entries(s.stubs || {})) if (!tracks.has(id)) tracks.set(id, t);
  if (!tracks.has(s.trackId)) return;
  const q = (s.queue || s.list || []).filter(id => tracks.has(id));
  player.queue = q.length ? q : [s.trackId];
  player.orig = (s.orig || q).filter(id => tracks.has(id));
  player.pos = player.queue[s.pos] === s.trackId ? s.pos : player.queue.indexOf(s.trackId);
  if (player.pos < 0) { player.queue.unshift(s.trackId); player.pos = 0; }
  player.shuffle = !!s.shuffle; player.repeat = s.repeat || 0; player.ctx = s.ctx || '';
  player.cur = tracks.get(s.trackId); player.cold = true; player.resumeAt = s.time || 0;
  emit('track'); emit('queue'); emit('state'); emit('time');
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); });
window.addEventListener('pagehide', saveSession);
