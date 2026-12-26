// JcMUsiC · Carátulas: del archivo, del teléfono, de YouTube o de MusicBrainz. Si no hay, una etiqueta de disco propia.
import { Blobs, Tracks } from './db.js';
import { settings, server, artUrl, esc, norm, getJSON, getBlob, emit } from './core.js';
import { tracks, info, primary } from './library.js';

const urls = new Map();      // `${id}:${big}` -> url o null
const missing = new Set();   // canciones del teléfono sin carátula en el archivo

const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
export const hueOf = s => hash(s || 'jcmusic') % 360;
const initials = s => { const w = (s || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean); return !w.length ? '' : (w.length === 1 ? w[0].slice(0, 2) : w[0][0] + w[1][0]).toUpperCase(); };

// Marca de carátula: la etiqueta de disco se ve al instante y la imagen se agrega cuando llega
export function cover(t, big = false, cls = '') {
  const i = info(t), name = i.artist || i.title;
  return `<span class="cv ${cls}${t.kind === 'radio' ? ' logo' : ''}" style="--h:${hueOf(norm(primary(name)))}" data-cv="${esc(t.id)}"${big ? ' data-big' : ''}><b>${esc(initials(t.kind === 'radio' ? t.title : primary(name)))}</b></span>`;
}
export function coverFor(name, id, cls = '') {
  return `<span class="cv ${cls}" style="--h:${hueOf(norm(name))}"${id ? ` data-cv="${esc(id)}"` : ''}><b>${esc(initials(name))}</b></span>`;
}
export function hydrate(root) {
  for (const el of root.querySelectorAll('[data-cv]:not([data-ok])')) {
    el.dataset.ok = '1';
    const t = tracks.get(el.dataset.cv); if (!t) continue;
    const big = el.hasAttribute('data-big');
    coverUrl(t, big).then(u => {
      if (!u || !el.isConnected) return;
      const img = new Image();
      img.alt = ''; img.decoding = 'async'; img.referrerPolicy = 'no-referrer';
      img.onload = () => { if (el.isConnected) { el.querySelector('img')?.remove(); el.appendChild(img); el.classList.add('has'); } };
      img.onerror = () => { if (t.kind === 'device') missing.add(t.id); urls.set(`${t.id}:${big ? 1 : 0}`, null); };
      img.src = u;
    });
  }
}

export async function coverUrl(t, big = false) {
  const k = `${t.id}:${big ? 1 : 0}`;
  if (urls.has(k)) return urls.get(k);
  let u = null;
  if (t.kind === 'radio') u = t.favicon || null;
  else if (t.hasArt || t.hasCover) u = await stored(t, big);
  if (!u && t.thumb) u = big ? t.thumb.replace(/\/(mq|hq)?default\.jpg/, '/hqdefault.jpg') : t.thumb;
  if (!u && t.kind === 'device' && server && !missing.has(t.id)) return `${artUrl(t.uri, big ? 640 : 160)}&v=${t.mod || 0}`;
  urls.set(k, u);
  return u;
}
async function stored(t, big) {
  try {
    let r = t.hasArt || t.thumbed ? await Blobs.get('art:' + t.id) : null;
    if (!r) {
      const old = await Blobs.get(t.id);
      if (!old?.cover) return null;
      r = await keepArt(t, old.cover);
    }
    return URL.createObjectURL(big ? r.big : r.small);
  } catch { return null; }
}
// Guarda la imagen en dos tamaños: la lista no decodifica fotos de 3000 píxeles
async function keepArt(t, blob) {
  const small = await shrink(blob, 160), big = await shrink(blob, 720);
  const r = { id: 'art:' + t.id, small, big };
  await Blobs.put(r);
  t.hasArt = true; await Tracks.put(t);
  return r;
}
async function shrink(blob, size) {
  const bm = await createImageBitmap(blob);
  const side = Math.min(bm.width, bm.height), out = Math.min(size, side);
  const c = document.createElement('canvas'); c.width = c.height = out;
  c.getContext('2d').drawImage(bm, (bm.width - side) / 2, (bm.height - side) / 2, side, side, 0, 0, out, out);
  bm.close?.();
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('imagen')), 'image/jpeg', 0.86));
}
export async function setArt(t, blob) {
  await keepArt(t, blob);
  for (const b of [0, 1]) { const u = urls.get(`${t.id}:${b}`); if (u?.startsWith('blob:')) URL.revokeObjectURL(u); urls.delete(`${t.id}:${b}`); }
  emit('art', t.id);
}

// Imagen para la notificación: la dirección del archivo si trae carátula, o una imagen como data:
export async function artData(t) {
  try {
    if (t.kind === 'device' && !t.hasArt) {
      if (missing.has(t.id) || !server) return label(t);
      const r = await fetch(`${artUrl(t.uri, 512)}`);
      if (r.ok) return t.uri;
      return label(t);
    }
    const u = await coverUrl(t, true);
    if (!u) return label(t);
    const b = u.startsWith('blob:') ? await (await fetch(u)).blob() : await getBlob(u);
    const s = await shrink(b, 400);
    return await new Promise(res => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = () => res(''); f.readAsDataURL(s); });
  } catch { return label(t); }
}
// Etiqueta de disco dibujada, para canciones sin imagen
function label(t) {
  const i = info(t), name = t.kind === 'radio' ? t.title : primary(i.artist || i.title), h = hueOf(norm(name)), n = 320;
  const c = document.createElement('canvas'); c.width = c.height = n;
  const g = c.getContext('2d');
  g.fillStyle = `hsl(${h} 34% 26%)`; g.fillRect(0, 0, n, n);
  g.strokeStyle = `hsl(${h} 40% 36%)`; g.lineWidth = 2;
  for (let r = 110; r < 230; r += 16) { g.beginPath(); g.arc(n / 2, n / 2, r, 0, 7); g.stroke(); }
  g.fillStyle = `hsl(${h} 60% 84%)`; g.font = '600 104px Barlow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(initials(name), n / 2, n / 2 + 6);
  return c.toDataURL('image/jpeg', 0.85);
}

/* ---------- Búsqueda en MusicBrainz y Cover Art Archive ----------
   Una consulta por segundo como máximo y solo para la canción que suena. Se acepta la imagen únicamente
   si coinciden el artista y el título, para no poner la carátula de otro tema. */
let lastCall = 0;
const pause = async () => { const w = lastCall + 1200 - Date.now(); lastCall = Math.max(Date.now(), lastCall + 1200); if (w > 0) await new Promise(r => setTimeout(r, w)); };
const plain = s => norm(s).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();
const lucene = s => s.replace(/["\\]/g, ' ').trim();
export async function findArt(t) {
  if (!settings.online || !navigator.onLine || t.kind === 'radio' || t.kind === 'yt' || t.artTried === 2) return false;
  if (t.hasArt || t.hasCover || t.thumb) return false;
  if (t.kind === 'device') {
    // Primero se confirma que el archivo no trae imagen propia
    if (!server) return false;
    if (!missing.has(t.id)) { try { const r = await fetch(`${artUrl(t.uri, 160)}&v=${t.mod || 0}`); if (r.ok) return false; if (r.status === 404) missing.add(t.id); else return false; } catch { return false; } }
  }
  const i = info(t), artist = primary(i.artist), title = i.title.replace(/\s*[([].*$/, '').trim();
  if (!artist || !title) return false;
  try {
    await pause();
    const q = `recording:"${lucene(title)}" AND artist:"${lucene(artist)}"`;
    const ask = () => getJSON(`https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(q)}&fmt=json&limit=12`);
    let d;
    // 503 significa servidor ocupado: un solo reintento
    try { d = await ask(); } catch (e) { if (e.status !== 503) throw e; await new Promise(r => setTimeout(r, 3000)); await pause(); d = await ask(); }
    const a = plain(artist), n = plain(title);
    const ok = (d.recordings || []).filter(r => {
      const ra = plain((r['artist-credit'] || []).map(c => c.name || c.artist?.name || '').join(' ')), rt = plain(r.title);
      return (ra.includes(a) || a.includes(ra)) && ra && (rt === n || rt.startsWith(n) || n.startsWith(rt));
    });
    const seen = new Set(), groups = [];
    for (const r of ok) for (const rel of r.releases || []) {
      const g = rel['release-group']; if (!g || seen.has(g.id)) continue;
      seen.add(g.id);
      const sec = g['secondary-types'] || [];
      groups.push({ id: g.id, rank: (g['primary-type'] === 'Album' ? 0 : g['primary-type'] === 'Single' ? 1 : 2) + (sec.includes('Compilation') ? 4 : 0) + (sec.includes('Live') ? 2 : 0) + (rel.status === 'Official' ? 0 : 3) });
    }
    groups.sort((x, y) => x.rank - y.rank);
    for (const g of groups.slice(0, 3)) {
      try {
        const b = await getBlob(`https://coverartarchive.org/release-group/${g.id}/front-500`);
        await setArt(t, b);
        return true;
      } catch (e) { if (e.status && e.status !== 404) break; }
    }
    t.artTried = 2; Tracks.put(t);
  } catch (e) { console.warn('carátula', e); }
  return false;
}

/* ---------- Color de ambiente: sale de la carátula ---------- */
const hues = new Map();
export async function tintOf(t) {
  if (hues.has(t.id)) return hues.get(t.id);
  const base = { h: hueOf(norm(primary(info(t).artist || info(t).title))), s: 45 };
  try {
    const u = await coverUrl(t, false);
    if (!u) return base;
    const img = new Image(); img.crossOrigin = 'anonymous'; img.src = u;
    await img.decode();
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 16, 16);
    const p = g.getImageData(0, 0, 16, 16).data;
    let x = 0, y = 0, w = 0, sat = 0;
    for (let k = 0; k < p.length; k += 4) {
      const r = p[k] / 255, gg = p[k + 1] / 255, b = p[k + 2] / 255, mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), d = mx - mn;
      if (d < 0.06) continue;
      let h = mx === r ? ((gg - b) / d) % 6 : mx === gg ? (b - r) / d + 2 : (r - gg) / d + 4;
      h *= Math.PI / 3;
      const ww = d * mx; x += Math.cos(h) * ww; y += Math.sin(h) * ww; w += ww; sat += (d / mx) * ww;
    }
    const out = w < 1.5 ? { h: 220, s: 6 } : { h: Math.round((Math.atan2(y, x) * 180 / Math.PI + 360) % 360), s: Math.round(Math.min(70, sat / w * 80)) };
    hues.set(t.id, out);
    return out;
  } catch { return base; }
}
