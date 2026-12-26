// JcMUsiC · Biblioteca: canciones, listas, favoritas, historial, artistas, álbumes y carpetas
import { Tracks, Blobs, Playlists, kvGet, kvSet, requestPersist } from './db.js';
import { readTags, probeDuration } from './meta.js';
import { RARE_EXT } from './decoder.js';
import { Native, settings, saveSettings, emit, uid, norm, extOf, MIME, toast } from './core.js';

export const tracks = new Map();
export const lib = { playlists: [], favs: [], favSet: new Set(), stats: {}, version: 0 };
const coll = new Intl.Collator('es', { sensitivity: 'base', numeric: true });

/* ================= Títulos y artistas limpios =================
   Los archivos bajados de internet traen "UB40 UB-40 - Tema (Official Video)" en el título y el nombre del programa
   en el artista. Aquí se separan sin tocar el archivo: lo que muestra la app sale de info(t). */
const JUNK_ARTIST = /^(<unknown>|unknown( artist)?|artista desconocido|desconocido|various( artists)?|music|música|musica|audio|downloads?|descargas?|youtube|whatsapp.*|telegram.*|snaptube.*|vidmate.*|tubidy.*|enlace pegado|null|undefined|www\..*|.*\.(com|net|org))( *[-–|].*)?$/i;
const NOISE = /\s*[([{][^)\]}]*\b(official|oficial|video ?clip|videoclip|vídeo|video|audio|lyrics?|letras?|visuali[sz]er|hd|hq|4k|1080p|720p|320 ?kbps|full album|con letra|subtitulad[oa]|color coded)\b[^)\]}]*[)\]}]/gi;
const NOISE_TAIL = /\s*[-|–—]?\s*\b(official (music )?(video|audio)|(video|audio) oficial|videoclip oficial|lyric video|con letra|hd|hq|4k)\s*$/i;
const DASH = /\s+[-–—]\s+|\s*[–—]\s*/;

function dedupeWords(s) {
  const out = []; const seen = new Set();
  for (const w of s.split(/\s+/)) {
    const k = norm(w).replace(/[^a-z0-9ñ]/g, '');
    if (k && k.length > 2 && seen.has(k)) continue;
    if (k) seen.add(k);
    out.push(w);
  }
  return out.join(' ');
}
const tidy = s => s.replace(/_/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–|.,]+|[\s\-–|,]+$/g, '').trim();
const cleanArtist = s => tidy((s || '').replace(/\s*-\s*topic$/i, '').replace(/([a-záéíóúñ0-9])vevo$/i, '$1'));

let junkTags = new Set();
// Una "etiqueta de artista" que acompaña a muchos temas con otros nombres delante del guion no es un artista
function findJunkTags() {
  const by = new Map();
  for (const t of tracks.values()) {
    if (t.kind === 'radio' || !t.artist) continue;
    const k = norm(t.artist);
    const e = by.get(k) || { n: 0, dash: 0, left: new Set() };
    e.n++;
    const m = (t.title || '').split(DASH);
    if (m.length > 1 && norm(m[0]) !== k) { e.dash++; e.left.add(norm(m[0])); }
    by.set(k, e);
  }
  junkTags = new Set([...by].filter(([, e]) => e.n >= 8 && e.dash / e.n > 0.5 && e.left.size >= 5).map(([k]) => k));
}

let cache = new WeakMap();
export function info(t) {
  if (!t) return { title: '', artist: '', album: '' };
  const hit = cache.get(t);
  if (hit && hit.rt === t.title && hit.ra === t.artist && hit.ut === t.uTitle && hit.ua === t.uArtist && hit.ub === t.uAlbum) return hit;
  const o = { rt: t.title, ra: t.artist, ut: t.uTitle, ua: t.uArtist, ub: t.uAlbum };
  if (t.kind === 'radio') { o.title = t.title || 'Radio'; o.artist = t.artist || ''; o.album = ''; }
  else {
    let title = (t.title || t.name || '').replace(/\.(mp3|m4a|aac|ogg|opus|flac|wav|webm|wma|amr)$/i, '');
    title = tidy(title.replace(NOISE, '').replace(NOISE_TAIL, '')) || t.title || t.name || '';
    title = title.replace(/^\d{1,3}(\.\s*|\s*-\s+|\s+-\s*)(?=\S)/, '');
    let artist = cleanArtist(t.artist);
    const parts = title.split(DASH).map(tidy).filter(Boolean);
    // En YouTube el autor es el canal: si el título dice "Artista - Tema", manda el título
    const bad = !artist || JUNK_ARTIST.test(artist) || junkTags.has(norm(t.artist)) || (!!t.ytId && parts.length > 1);
    if (parts.length > 1) {
      if (bad) { artist = cleanArtist(dedupeWords(parts[0])); title = parts.slice(1).join(' - '); }
      else {
        const a = norm(artist), l = norm(parts[0]);
        if (l === a || l.startsWith(a) || a.startsWith(l)) title = parts.slice(1).join(' - ');
      }
    } else if (bad) artist = '';
    let album = tidy(t.album || '');
    if (/^(<unknown>|unknown|music|música|downloads?|descargas?|youtube|audio|whatsapp.*|0)$/i.test(album) || junkTags.has(norm(t.artist)) && JUNK_ARTIST.test(album)) album = '';
    o.title = t.uTitle || title; o.artist = t.uArtist ?? artist; o.album = t.uAlbum ?? album;
  }
  o.key = norm(primary(o.artist));
  o.hay = norm(`${o.title} ${o.artist} ${o.album}`);
  cache.set(t, o);
  return o;
}
export const primary = a => (a || '').split(/\s+(?:feat\.?|ft\.?|featuring)\s+|\s*[;/]\s*|\s*[([](?:feat|ft)/i)[0].trim();
export const sub = t => t.kind === 'radio' ? (t.now || t.artist || 'Radio en vivo') : (info(t).artist || info(t).album || 'Artista sin nombre');

/* ================= Carga y cambios ================= */
export async function loadLibrary() {
  const [all, pls, favs, stats] = await Promise.all([Tracks.getAll(), Playlists.getAll(), kvGet('favs', []), kvGet('stats', {})]);
  tracks.clear();
  for (const t of all) { if (t.kind === 'yt') t.kept = true; tracks.set(t.id, t); }
  lib.playlists = pls.sort((a, b) => a.created - b.created);
  lib.favs = favs; lib.favSet = new Set(favs); lib.stats = stats;
  favStations();
  changed();
}
export function changed() {
  lib.version++;
  findJunkTags();
  cache = new WeakMap();
  memo.clear();
  emit('library');
}
export async function saveTrack(t) { if (t.kind !== 'radio' && !(t.kind === 'yt' && !t.kept)) await Tracks.put(t); }

export const isMusic = t => t.kind === 'device' || t.kind === 'local' || (t.kind === 'yt' && t.kept);
const isPhone = t => t.kind === 'device' || (t.kind === 'local' && !t.ytId);

/* ================= Consultas (con memoria hasta que cambia la biblioteca) ================= */
const memo = new Map();
const once = (k, f) => { if (!memo.has(k)) memo.set(k, f()); return memo.get(k); };
const CMP = {
  added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0),
  title: (a, b) => coll.compare(info(a).title, info(b).title),
  artist: (a, b) => (!info(a).artist - !info(b).artist) || coll.compare(info(a).artist, info(b).artist) || coll.compare(info(a).title, info(b).title),
  duration: (a, b) => (a.duration || 0) - (b.duration || 0),
  plays: (a, b) => (lib.stats[b.id]?.n || 0) - (lib.stats[a.id]?.n || 0) || (b.addedAt || 0) - (a.addedAt || 0),
};
export function songIds(view = 'songs', sort = settings.libSort) {
  return once(`ids:${view}:${sort}`, () => {
    const keep = view === 'yt' ? t => t.kind === 'local' && !!t.ytId : isPhone;
    return [...tracks.values()].filter(keep).sort(CMP[sort] || CMP.added).map(t => t.id);
  });
}
export const sortIds = (ids, key) => [...ids].sort((a, b) => CMP[key](tracks.get(a), tracks.get(b)));
const allMusic = () => once('all', () => [...tracks.values()].filter(t => t.kind === 'device' || t.kind === 'local'));
function group(name, keyOf, labelOf) {
  return once('g:' + name, () => {
    const m = new Map();
    for (const t of allMusic()) {
      const k = keyOf(t); if (!k) continue;
      let g = m.get(k);
      if (!g) m.set(k, g = { key: k, names: new Map(), ids: [], artist: '' });
      const l = labelOf(t); g.names.set(l, (g.names.get(l) || 0) + 1);
      g.ids.push(t.id);
    }
    const out = [...m.values()];
    for (const g of out) { g.name = [...g.names].sort((a, b) => b[1] - a[1])[0][0]; delete g.names; }
    return out.sort((a, b) => coll.compare(a.name, b.name));
  });
}
export const artists = () => group('artist', t => info(t).key, t => primary(info(t).artist));
export const albums = () => once('albums', () => group('album', t => info(t).album ? norm(info(t).album) + '|' + info(t).key : '', t => info(t).album)
  .map(g => ({ ...g, artist: primary(info(tracks.get(g.ids[0])).artist), ids: [...g.ids].sort((a, b) => (tracks.get(a).track || 0) - (tracks.get(b).track || 0) || CMP.title(tracks.get(a), tracks.get(b))) }))
  .filter(g => g.ids.length > 1));
export const folders = () => group('folder', t => t.folder || '', t => t.folder.split('/').filter(Boolean).pop() || t.folder);
export const recentIds = (n = 100) => Object.entries(lib.stats).filter(([id]) => tracks.has(id) && tracks.get(id).kind !== 'radio').sort((a, b) => (b[1].last || 0) - (a[1].last || 0)).slice(0, n).map(e => e[0]);
export const topIds = (n = 50) => Object.entries(lib.stats).filter(([id, s]) => tracks.has(id) && tracks.get(id).kind !== 'radio' && s.n > 1).sort((a, b) => b[1].n - a[1].n).slice(0, n).map(e => e[0]);
export const favIds = () => lib.favs.filter(id => tracks.has(id));
export const playlist = id => lib.playlists.find(p => p.id === id);

export function search(q) {
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return { songs: [], artists: [], albums: [], lists: [] };
  const all = s => words.every(w => s.includes(w));
  const score = t => { const i = info(t), h = norm(i.title); return (h.startsWith(words[0]) ? 0 : h.includes(words[0]) ? 1 : 2); };
  return {
    songs: allMusic().filter(t => all(info(t).hay)).sort((a, b) => score(a) - score(b) || CMP.title(a, b)).map(t => t.id),
    artists: artists().filter(g => all(norm(g.name))).slice(0, 12),
    albums: albums().filter(g => all(norm(g.name))).slice(0, 12),
    lists: lib.playlists.filter(p => all(norm(p.name))),
  };
}

/* ================= Favoritas e historial ================= */
export const isFavTrack = id => lib.favSet.has(id);
export async function toggleFavTrack(id, force) {
  const on = force ?? !lib.favSet.has(id);
  const t = tracks.get(id); if (!t || t.kind === 'radio' || on === lib.favSet.has(id)) return on;
  if (on) {
    if (t.kind === 'yt' && !t.kept) { t.kept = true; await Tracks.put(t); }
    lib.favs = [id, ...lib.favs]; lib.favSet.add(id);
  } else { lib.favs = lib.favs.filter(x => x !== id); lib.favSet.delete(id); }
  await kvSet('favs', lib.favs);
  emit('favs', id);
  return on;
}
let statT;
export function countPlay(id) {
  const t = tracks.get(id); if (!t || t.kind === 'radio' || (t.kind === 'yt' && !t.kept)) return;
  const s = lib.stats[id] || { n: 0 };
  lib.stats[id] = { n: s.n + 1, last: Date.now() };
  clearTimeout(statT); statT = setTimeout(() => kvSet('stats', lib.stats), 1500);
  memo.delete('ids:songs:plays'); memo.delete('ids:yt:plays');
  emit('stats');
}

/* ================= Radios favoritas ================= */
export function favStations() {
  return settings.radioFavs.map(f => { const st = { kind: 'radio', ...f, id: f.id || 'radio:' + f.uuid }; if (!tracks.has(st.id)) tracks.set(st.id, st); return tracks.get(st.id); });
}
export const isFavStation = uuid => settings.radioFavs.some(f => f.uuid === uuid);
export function toggleStation(id) {
  const st = tracks.get(id); if (!st) return;
  if (isFavStation(st.uuid)) settings.radioFavs = settings.radioFavs.filter(f => f.uuid !== st.uuid);
  else settings.radioFavs.push({ id: st.id, uuid: st.uuid, kind: 'radio', title: st.title, artist: st.artist, url: st.url, md: st.md || null, alt: st.alt || [], favicon: st.favicon, codec: st.codec, bitrate: st.bitrate });
  saveSettings();
  emit('radios');
  toast(isFavStation(st.uuid) ? 'Agregada a tus radios' : 'Quitada de tus radios', 1500);
}

/* ================= Importar y escanear ================= */
export async function addFiles(fileList, pl = null) {
  const files = [...fileList];
  if (!files.length) return [];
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
  if (pl && added.length) { pl.trackIds.push(...added); await Playlists.put(pl); }
  changed();
  toast(`${added.length} ${added.length === 1 ? 'audio agregado' : 'audios agregados'}`);
  requestPersist();
  return added;
}

let scanning = null;
export function scanDevice(silent = false) {
  if (!Native) return Promise.resolve(0);
  return scanning ||= doScan(silent).finally(() => { scanning = null; });
}
async function doScan(silent) {
  if (!silent) toast('Leyendo la música del teléfono…', 10000);
  try {
    const r = await Native.scan();
    const list = r.tracks || [];
    const hidden = new Set(settings.hiddenDev);
    const seen = new Set(); const now = Date.now();
    const batch = [];
    let fresh = 0;
    list.forEach((x, i) => {
      const id = 'dev:' + x.id;
      if (hidden.has(id)) return;
      seen.add(id);
      const prev = tracks.get(id);
      const folder = x.path ? x.path.replace(/\/[^/]*$/, '').replace(/^\/storage\/(emulated\/\d+|[^/]+)/, '') || '/' : prev?.folder || '';
      const base = { id, kind: 'device', uri: x.uri, name: x.name || '', ext: extOf(x.name), title: x.title || x.name,
        artist: x.artist && x.artist !== '<unknown>' ? x.artist : '', album: x.album || '', duration: (x.duration || 0) / 1000,
        size: x.size || 0, mime: x.mime || '', mod: x.mod || 0, track: x.track || 0, folder };
      if (prev && Object.keys(base).every(k => prev[k] === base[k])) return;
      const same = prev && prev.mod === base.mod;
      const t = Object.assign(prev || { addedAt: x.dateAdded ? x.dateAdded * 1000 : now - i }, base);
      if (!same) { delete t.lufs; }
      if (!prev) fresh++;
      tracks.set(id, t); batch.push(t);
    });
    if (batch.length) await Tracks.putMany(batch);
    const gone = [...tracks.values()].filter(t => t.kind === 'device' && !seen.has(t.id));
    // Una lista vacía con biblioteca llena suele ser un permiso retirado o una tarjeta desconectada: no se borra nada
    const wipe = gone.length && !(silent && !list.length);
    if (wipe) for (const t of gone) { tracks.delete(t.id); await Tracks.del(t.id); }
    if (batch.length || wipe) changed();
    if (!silent) toast(seen.size ? `${seen.size} canciones del teléfono` + (fresh && fresh < seen.size ? `, ${fresh} nuevas` : '') : 'No encontré música en el teléfono', 3500);
    else if (fresh) toast(fresh === 1 ? 'Encontré 1 canción nueva' : `Encontré ${fresh} canciones nuevas`, 2500);
    return seen.size;
  } catch (e) {
    if (!silent) toast('No se pudo leer la música: ' + (e.message || e), 4500);
    return 0;
  }
}

/* ================= Quitar y editar ================= */
export async function removeTracks(ids) {
  for (const id of ids) {
    const t = tracks.get(id); if (!t) continue;
    if (t.kind === 'device') settings.hiddenDev.push(id);
    await Tracks.del(id); await Blobs.del(id); await Blobs.del('conv:' + id); await Blobs.del('art:' + id);
    tracks.delete(id);
    delete lib.stats[id];
  }
  const dead = new Set(ids);
  for (const p of lib.playlists) { const n = p.trackIds.length; p.trackIds = p.trackIds.filter(x => !dead.has(x)); if (p.trackIds.length !== n) await Playlists.put(p); }
  if (lib.favs.some(x => dead.has(x))) { lib.favs = lib.favs.filter(x => !dead.has(x)); lib.favSet = new Set(lib.favs); await kvSet('favs', lib.favs); }
  await kvSet('stats', lib.stats);
  saveSettings();
  emit('removed', dead);
  changed();
}
export async function editTrack(t, { title, artist, album }) {
  t.uTitle = title || undefined; t.uArtist = artist; t.uAlbum = album;
  await Tracks.put(t);
  changed();
}

/* ================= Listas ================= */
export async function createList(name, ids = []) {
  const p = { id: 'pl:' + uid(), name, trackIds: [...ids], created: Date.now() };
  await keep(ids);
  lib.playlists.push(p); await Playlists.put(p); changed();
  return p;
}
export async function saveList(p) { await Playlists.put(p); emit('library'); }
export async function deleteList(p) { await Playlists.del(p.id); lib.playlists = lib.playlists.filter(x => x !== p); changed(); }
export async function addToList(p, ids) { await keep(ids); p.trackIds.push(...ids); await Playlists.put(p); emit('library'); }
// Las canciones en línea de YouTube se guardan solo cuando entran a una lista o a favoritas
async function keep(ids) { for (const id of ids) { const t = tracks.get(id); if (t && t.kind === 'yt' && !t.kept) { t.kept = true; await Tracks.put(t); } } }

export async function wipeLibrary() {
  for (const t of [...tracks.values()]) { if (t.kind === 'radio') continue; await Tracks.del(t.id); await Blobs.del(t.id); await Blobs.del('conv:' + t.id); await Blobs.del('art:' + t.id); tracks.delete(t.id); }
  for (const p of lib.playlists) await Playlists.del(p.id);
  lib.playlists = []; lib.favs = []; lib.favSet = new Set(); lib.stats = {}; settings.hiddenDev = [];
  await kvSet('favs', []); await kvSet('stats', {}); await kvSet('session', null);
  saveSettings();
  emit('removed', null);
  changed();
}
