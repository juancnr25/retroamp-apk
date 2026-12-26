// JcMUsiC · Letras sincronizadas desde LRCLIB (servicio abierto, sin clave). Se guardan para verlas sin internet.
import { kvGet, kvSet } from './db.js';
import { settings, getJSON, norm, VERSION, NATIVE } from './core.js';
import { info, primary } from './library.js';

const LINE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
export function parseLrc(txt) {
  const out = [];
  for (const raw of (txt || '').split(/\r?\n/)) {
    const text = raw.replace(LINE, '').trim();
    for (const m of raw.matchAll(LINE)) out.push({ t: +m[1] * 60 + +m[2] + (m[3] ? +('0.' + m[3]) : 0), text });
  }
  return out.sort((a, b) => a.t - b.t);
}
const headers = NATIVE ? {} : { 'Lrclib-Client': `JcMUsiC ${VERSION} (https://github.com/juancnr25/retroamp-apk)` };
const plain = s => norm(s).replace(/[^a-z0-9ñ ]/g, '').replace(/\s+/g, ' ').trim();

export async function lyricsFor(t) {
  if (!t || t.kind === 'radio') return { state: 'none' };
  const i = info(t);
  const title = i.title.replace(/\s*[([].*$/, '').trim() || i.title, artist = primary(i.artist), dur = Math.round(t.duration || 0);
  const key = 'lyr:' + plain(artist) + '|' + plain(title) + '|' + Math.round(dur / 5);
  const hit = await kvGet(key, null);
  if (hit && (hit.synced || hit.plain || Date.now() - hit.at < 7 * 864e5)) return pack(hit);
  if (!settings.online) return { state: 'off' };
  if (!title) return { state: 'none' };
  const API = 'https://lrclib.net/api/';
  let r = null, failed = null;
  if (artist && dur) {
    try { r = await getJSON(`${API}get?track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}&duration=${dur}`, { headers }); }
    catch (e) { if (e.status !== 404) failed = e; }
  }
  if (!r && !failed) {
    try {
      const q = artist ? `track_name=${encodeURIComponent(title)}&artist_name=${encodeURIComponent(artist)}` : `q=${encodeURIComponent(title)}`;
      const list = await getJSON(`${API}search?${q}`, { headers });
      const a = plain(artist), n = plain(title);
      const near = (Array.isArray(list) ? list : []).filter(x => {
        const xa = plain(x.artistName), xt = plain(x.trackName);
        return (!a || xa.includes(a) || a.includes(xa)) && (xt.includes(n) || n.includes(xt)) && (!dur || Math.abs((x.duration || 0) - dur) <= 12);
      }).sort((x, y) => (!x.syncedLyrics - !y.syncedLyrics) || Math.abs(x.duration - dur) - Math.abs(y.duration - dur));
      r = near[0] || null;
      // La sincronía solo vale si la versión dura casi lo mismo
      if (r && dur && Math.abs((r.duration || 0) - dur) > 4) r = { ...r, plainLyrics: r.plainLyrics || (r.syncedLyrics || '').replace(LINE, '').trim(), syncedLyrics: null };
    } catch (e) { failed = e; }
  }
  if (failed) return { state: 'error', message: navigator.onLine ? (failed.message || 'sin respuesta') : 'sin conexión' };
  const rec = { at: Date.now(), synced: r?.syncedLyrics || '', plain: r?.plainLyrics || '', instrumental: !!r?.instrumental };
  kvSet(key, rec);
  return pack(rec);
}
function pack(r) {
  if (r.synced) { const lines = parseLrc(r.synced); if (lines.length > 1) return { state: 'synced', lines }; }
  if (r.plain) return { state: 'plain', lines: r.plain.split(/\r?\n/).map(text => ({ text })) };
  return { state: r.instrumental ? 'instrumental' : 'none' };
}
